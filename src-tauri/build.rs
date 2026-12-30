fn main() {
    println!("cargo:rerun-if-env-changed=JAMENDO_CLIENT_ID");
    #[cfg(feature = "desktop")]
    tauri_build::build()
}
