use std::time::Duration;

use serde::Serialize;
use skinwatch_core::types::SteamAccount;
use skinwatch_steam::openid::{LOGIN_TIMEOUT, LoginAttempt, LoginRequest, Params, random_id};
use skinwatch_steam::{SteamError, profile};
use tokio::sync::watch;
use tokio::time::{Instant, timeout};

use crate::{Engine, EngineError};

const LONGEST_WAIT: Duration = Duration::from_secs(25);
const PROFILE_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Default)]
pub struct Login {
    attempt: u64,
    remote: Option<RemoteLogin>,
}

struct RemoteLogin {
    id: String,
    started: Instant,
    progress: Progress,
}

enum Progress {
    Open(LoginRequest),
    Checking,
    Done(Result<SteamAccount, EngineError>),
}

#[derive(Debug, Serialize)]
pub struct LoginStart {
    pub id: String,
    pub url: String,
}

impl Login {
    fn restart(&mut self, remote: Option<RemoteLogin>) {
        self.attempt += 1;
        self.remote = remote;
    }

    fn progress(&self, id: &str) -> Option<&RemoteLogin> {
        self.remote.as_ref().filter(|remote| remote.id == id)
    }

    fn take(&mut self, query: &str) -> Option<(u64, LoginRequest, Params)> {
        let remote = self.remote.as_mut().filter(|remote| !remote.is_expired())?;
        let Progress::Open(request) = &remote.progress else {
            return None;
        };
        let answer = request.answer(query)?;
        let request = request.clone();
        remote.progress = Progress::Checking;
        Some((self.attempt, request, answer))
    }
}

impl RemoteLogin {
    fn is_expired(&self) -> bool {
        matches!(self.progress, Progress::Open(_)) && self.started.elapsed() >= LOGIN_TIMEOUT
    }
}

async fn replaced(login: &mut watch::Receiver<Login>, mine: u64) {
    let _ = login.wait_for(|login| login.attempt != mine).await;
}

impl Engine {
    pub async fn steam_login(
        &self,
        open_browser: impl Fn(&str) -> Result<(), EngineError> + Send,
    ) -> Result<SteamAccount, EngineError> {
        let mut login = self.login.subscribe();
        let mut mine = 0;
        self.login.send_modify(|login| {
            login.restart(None);
            mine = login.attempt;
        });
        let account = async {
            let attempt = LoginAttempt::start().await?;
            open_browser(attempt.login_url())?;
            let steam_id = attempt.finish(&self.http).await?;
            Ok::<_, EngineError>(self.verified_account(steam_id).await)
        };
        let account = tokio::select! {
            biased;
            () = replaced(&mut login, mine) => return Err(SteamError::LoginCancelled.into()),
            account = account => account?,
        };
        self.set_account(account).await
    }

    pub async fn steam_cancel_login(&self) -> Result<(), EngineError> {
        self.login.send_modify(|login| login.restart(None));
        Ok(())
    }

    pub async fn steam_begin_login(&self, return_url: &str) -> Result<LoginStart, EngineError> {
        let (request, id) = LoginRequest::new(return_url)
            .zip(random_id())
            .ok_or_else(EngineError::internal)?;
        let start = LoginStart {
            id: id.clone(),
            url: request.url().into(),
        };
        self.login.send_modify(|login| {
            login.restart(Some(RemoteLogin {
                id,
                started: Instant::now(),
                progress: Progress::Open(request),
            }));
        });
        Ok(start)
    }

    pub async fn steam_await_login(&self, id: &str) -> Result<Option<SteamAccount>, EngineError> {
        let mut login = self.login.subscribe();
        let settled = login.wait_for(|login| {
            login
                .progress(id)
                .is_none_or(|remote| matches!(remote.progress, Progress::Done(_)))
        });
        let _ = timeout(LONGEST_WAIT, settled).await;
        match login.borrow().progress(id) {
            None => Err(SteamError::LoginCancelled.into()),
            Some(remote) if remote.is_expired() => Err(SteamError::LoginTimeout.into()),
            Some(remote) => match &remote.progress {
                Progress::Done(result) => result.clone().map(Some),
                Progress::Open(_) | Progress::Checking => Ok(None),
            },
        }
    }

    pub async fn steam_finish_login(&self, query: &str) -> Result<(), EngineError> {
        let mut login = self.login.subscribe();
        let mut taken = None;
        self.login.send_if_modified(|login| {
            taken = login.take(query);
            false
        });
        let (mine, request, answer) = taken.ok_or(SteamError::LoginRejected)?;
        let verify_url = format!("{}/openid/login", self.steam_url);
        let account = async {
            let steam_id = request.verify(&self.http, &verify_url, &answer).await?;
            Ok(self.verified_account(steam_id).await)
        };
        let account = tokio::select! {
            biased;
            () = replaced(&mut login, mine) => Err(SteamError::LoginCancelled.into()),
            account = account => account,
        };
        let result = match account {
            Ok(account) => self.set_account(account).await,
            Err(refused) => Err(refused),
        };
        self.login.send_if_modified(|login| {
            let current = login.attempt == mine;
            if let Some(remote) = login.remote.as_mut().filter(|_| current) {
                remote.progress = Progress::Done(result.clone());
            }
            current
        });
        result.map(|_| ())
    }

    async fn verified_account(&self, steam_id: String) -> SteamAccount {
        let resolved = profile::resolve_at(&self.http, &self.steam_url, &steam_id);
        match timeout(PROFILE_TIMEOUT, resolved).await {
            Ok(Ok(account)) if account.steam_id == steam_id => SteamAccount {
                verified: true,
                ..account
            },
            _ => SteamAccount {
                name: steam_id.clone(),
                steam_id,
                avatar_url: None,
                verified: true,
            },
        }
    }
}
