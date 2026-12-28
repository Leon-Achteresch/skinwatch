use std::net::IpAddr;
use std::sync::Arc;
use std::time::Instant;

use axum::http::StatusCode;
use axum::response::Response;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use skinwatch_core::now_ms;

use crate::Shared;
use crate::devices::Device;
use crate::login::{Proof, Refusal, valid_password};
use crate::routes::{Failure, account, sign_in, unreadable};

pub const DELETE: &str = "delete_account";
pub const COMMANDS: [&str; 4] = [
    "change_password",
    "change_email",
    "create_recovery_code",
    DELETE,
];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewPassword {
    current: String,
    next: String,
    sign_out_others: bool,
}

#[derive(Deserialize)]
struct NewEmail {
    password: String,
    email: String,
}

#[derive(Deserialize)]
struct Confirmation {
    password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reset {
    email: String,
    password: String,
    code: String,
    device_name: String,
}

struct Request {
    shared: Arc<Shared>,
    device: Device,
    from: IpAddr,
}

fn read<T: DeserializeOwned>(args: Value) -> Result<T, Failure> {
    serde_json::from_value(args).map_err(|_| unreadable())
}

fn managed(shared: &Shared) -> Result<(), Refusal> {
    match shared.login.manages_accounts() {
        true => Ok(()),
        false => Err(Refusal::Unsupported),
    }
}

pub async fn run(
    shared: Arc<Shared>,
    device: Device,
    from: IpAddr,
    command: String,
    args: Value,
) -> Result<Value, Failure> {
    let _change = shared.change(device.guest()).await;
    let device = shared.device(&device.id)?;
    let request = Request {
        shared,
        device,
        from,
    };
    match command.as_str() {
        "change_password" => request.change_password(read(args)?).await,
        "change_email" => request.change_email(read(args)?).await,
        "create_recovery_code" => request.create_recovery_code(read(args)?).await,
        DELETE => request.delete_account(read(args)?).await,
        _ => Err(Failure::not_found()),
    }
}

impl Request {
    async fn prove(&self, password: &str) -> Result<Proof, Failure> {
        let known = self.device.account.as_ref();
        let proof = self
            .shared
            .login
            .prove(self.from, known, password, now_ms());
        proof.await.map_err(|refusal| match refusal {
            Refusal::Wrong => Failure::new(
                StatusCode::FORBIDDEN,
                "invalid_login",
                "Das Passwort stimmt nicht.",
            ),
            other => other.into(),
        })
    }

    fn only_guests(&self) -> Result<(), Failure> {
        let known = self.device.account.as_ref();
        match known.filter(|account| !self.shared.login.is_owner(&account.email)) {
            Some(_) => Ok(managed(&self.shared)?),
            None => Err(Failure::new(
                StatusCode::FORBIDDEN,
                "owner_only",
                "Das Konto des Betreibers lässt sich hier nicht ändern oder löschen.",
            )),
        }
    }

    async fn change_password(&self, given: NewPassword) -> Result<Value, Failure> {
        valid_password(&given.next)?;
        let proof = self.prove(&given.current).await?;
        self.shared
            .login
            .change_password(&proof, &given.next)
            .await?;
        if given.sign_out_others {
            let forgotten = self.shared.recovery().remove(&proof.account.id);
            let own = Some(&*self.device.id);
            let signed_out = self.shared.sign_out(self.device.guest(), own);
            forgotten.and(signed_out).map_err(|_| Failure::internal())?;
        }
        Ok(account(&self.shared, &self.device))
    }

    async fn change_email(&self, given: NewEmail) -> Result<Value, Failure> {
        self.only_guests()?;
        let id = self.prove(&given.password).await?.account.id;
        let changed = self.shared.login.change_email(&id, &given.email, now_ms());
        let email = changed.await?;
        let renamed = self.shared.devices().rename(&id, &email);
        let followed = self.shared.recovery().rename(&id, &email);
        renamed.and(followed).map_err(|_| Failure::internal())?;
        Ok(account(&self.shared, &self.shared.device(&self.device.id)?))
    }

    async fn create_recovery_code(&self, given: Confirmation) -> Result<Value, Failure> {
        managed(&self.shared)?;
        let account = self.prove(&given.password).await?.account;
        let code = self.shared.recovery().create(account, now_ms());
        let code = code.map_err(|_| Failure::internal())?;
        Ok(json!({ "code": code }))
    }

    async fn delete_account(&self, given: Confirmation) -> Result<Value, Failure> {
        self.only_guests()?;
        let id = self.prove(&given.password).await?.account.id;
        self.shared.login.can_remove(&id).await?;
        self.shared.backend.erase(id.clone()).await?;
        if let Err(refusal) = self.shared.login.remove_user(&id).await {
            self.shared.backend.reopen(&id);
            return Err(refusal.into());
        }
        let forgotten = self.shared.recovery().remove(&id);
        let signed_out = self.shared.sign_out(Some(&id), None);
        forgotten.and(signed_out).map_err(|_| Failure::internal())?;
        Ok(Value::Null)
    }
}

pub async fn recover(shared: Arc<Shared>, from: IpAddr, reset: Reset) -> Result<Response, Failure> {
    managed(&shared)?;
    valid_password(&reset.password)?;
    let found = || shared.recovery().find(&reset.email, &reset.code);
    let known = shared.login.guess(from, now_ms(), found).await?;
    let id = known.id.clone();
    let guest = Some(known).filter(|known| !shared.login.is_owner(&known.email));
    let _change = shared.change(guest.as_ref().map(|guest| &*guest.id)).await;
    if found().is_none() {
        return Err(Refusal::WrongCode.into());
    }
    let done = shared.login.reset_password(&id, &reset.password).await;
    if done == Err(Refusal::Gone) {
        let _ = shared.recovery().remove(&id);
    }
    done?;
    let forgotten = shared.recovery().remove(&id);
    let signed_out = shared.sign_out(guest.as_ref().map(|guest| &*guest.id), None);
    forgotten.and(signed_out).map_err(|_| Failure::internal())?;
    sign_in(&shared, guest, &reset.device_name, Instant::now()).await
}

pub fn export(shared: &Shared, own: &Device, mut data: Value) -> Value {
    let devices = shared.devices().list(now_ms()).into_iter();
    let devices = devices
        .filter(|device| device.guest() == own.guest())
        .map(|device| {
            json!({
                "name": device.name,
                "createdAt": device.created_at,
                "lastSeenAt": device.last_seen_at,
            })
        });
    data["devices"] = devices.collect();
    data["email"] = json!(shared.email(own));
    data["exportedAt"] = json!(now_ms());
    data
}
