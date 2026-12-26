fn main() {
    // On Windows the DLL looks N-API up in the process that loads it (napi's
    // `dyn-symbols`), so it needs no link setup of its own; napi's own build
    // script still asks the MinGW linker for `libnode.dll`, which
    // native/build.ts satisfies with an empty stub.  Elsewhere, a check or a
    // test build of the crate takes the setup.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        napi_build::setup();
    }
    // The compiled resource with the file's details, which native/build.ts
    // makes for the version it builds.
    if let Ok(details) = std::env::var("ARROXY_FILE_DETAILS") {
        println!("cargo:rustc-cdylib-link-arg={details}");
    }
}
