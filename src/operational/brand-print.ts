// Saves part of the page as a PDF through the browser's own "Save as PDF". A copy of it is laid out
// on the chosen paper and everything else is hidden. `size` is a CSS page size, e.g. "1280px 720px".

export async function printPublication(source: HTMLElement, size: string, title: string, rootClass = "") {
  const root = document.createElement("div");
  // The copy keeps the brand studio's own class so its colours and fonts still apply.
  root.className = `byb byb-print-root ${rootClass}`;
  const copy = source.cloneNode(true) as HTMLElement;
  root.append(copy);
  for (const details of copy.querySelectorAll("details")) details.open = true;
  for (const dialog of copy.querySelectorAll("dialog")) dialog.remove();
  // Off-screen pictures are loaded lazily; a print needs all of them now.
  const pictures = [...copy.querySelectorAll("img")];
  for (const picture of pictures) picture.loading = "eager";
  const page = document.createElement("style");
  page.textContent = `@page { size: ${size}; margin: 0; }`;
  document.head.append(page);
  document.body.append(root);
  document.body.classList.add("byb-printing");
  const previousTitle = document.title;
  document.title = title;
  await Promise.all(pictures.map((picture) => picture.decode().catch(() => undefined)));
  await document.fonts.ready;
  const done = () => {
    document.body.classList.remove("byb-printing");
    document.title = previousTitle;
    root.remove();
    page.remove();
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
}
