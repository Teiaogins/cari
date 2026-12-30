(() => {
  const { url, version, size } = window.CARI_DOWNLOAD ?? {};
  const all = (selector) => document.querySelectorAll(selector);

  for (const node of all("[data-version]")) {
    if (version) node.textContent = version;
  }
  for (const node of all("[data-size]")) {
    if (size) node.textContent = size;
  }

  const installer = URL.canParse(url) ? new URL(url) : null;
  const ready =
    installer?.protocol === "https:" && installer.pathname.endsWith(".exe");

  for (const node of all("[data-ready]")) node.hidden = !ready;
  for (const node of all("[data-waiting]")) node.hidden = ready;
  if (!ready) return;

  for (const node of all("[data-file]")) {
    node.textContent = installer.pathname.split("/").pop();
  }
  for (const link of all("[data-download]")) {
    link.href = installer.href;
    link.addEventListener("click", () => {
      document.querySelector("#download-status").textContent =
        "Your download is starting. Open the file when it’s done.";
    });
  }
})();
