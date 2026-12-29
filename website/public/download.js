(() => {
  const { url, version, size } = window.CARI_DOWNLOAD ?? {};

  for (const node of document.querySelectorAll("[data-version]")) {
    if (version) node.textContent = version;
  }
  for (const node of document.querySelectorAll("[data-size]")) {
    if (size) node.textContent = size;
  }

  let installer;
  try {
    installer = new URL(url);
  } catch {
    return;
  }
  if (installer.protocol !== "https:" || !installer.pathname.endsWith(".exe")) {
    return;
  }

  document.querySelector("#download-link").href = installer.href;
  document.querySelector("#download-ready").hidden = false;
  document.querySelector("#download-waiting").hidden = true;
})();
