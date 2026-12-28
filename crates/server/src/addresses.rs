use std::net::IpAddr;

use if_addrs::Interface;

const HOME_NETWORK_NAMES: [&str; 4] = ["en", "eth", "wl", "wi"];

fn interfaces() -> Vec<Interface> {
    if_addrs::get_if_addrs().unwrap_or_default()
}

pub fn is_local(ip: IpAddr) -> bool {
    ip.is_loopback() || interfaces().iter().any(|interface| interface.ip() == ip)
}

pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_loopback() || ip.is_private(),
        IpAddr::V6(ip) => ip.is_loopback() || ip.is_unique_local(),
    }
}

pub fn reachable(bound: IpAddr) -> Option<IpAddr> {
    if bound.is_unspecified() {
        home_address(interfaces())
    } else {
        Some(bound)
    }
}

fn home_address(interfaces: Vec<Interface>) -> Option<IpAddr> {
    interfaces
        .into_iter()
        .filter(|interface| matches!(interface.ip(), IpAddr::V4(ip) if ip.is_private()))
        .min_by_key(|interface| {
            let name = interface.name.to_ascii_lowercase();
            !HOME_NETWORK_NAMES
                .iter()
                .any(|prefix| name.starts_with(prefix))
        })
        .map(|interface| interface.ip())
}
