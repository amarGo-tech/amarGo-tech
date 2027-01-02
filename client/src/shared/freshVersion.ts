const awayMs = 10 * 60_000;

// These pages stay open for days. When someone comes back to one after a
// while and a newer version has been published, load it.
export function reloadWhenOutdated() {
  const current = document.querySelector('script[src^="/assets/"]')?.getAttribute("src");
  if (!current) return;
  let hiddenAt = Date.now();

  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    if (Date.now() - hiddenAt < awayMs) return;
    const page = await fetch("/index.html", { cache: "no-store" }).then((response) => response.text()).catch(() => "");
    if (page.includes('src="/assets/') && !page.includes(current)) window.location.reload();
  });
}
