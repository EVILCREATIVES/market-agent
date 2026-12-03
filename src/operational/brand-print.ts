// Saves a publication as a PDF exactly as it is shown on screen, through the browser's own
// "Save as PDF". A copy of the page is laid out on the chosen paper and everything else is hidden.

const pageSize = { portrait: "A4 portrait", landscape: "A4 landscape" };

export async function printPublication(source: HTMLElement, orientation: keyof typeof pageSize, title: string) {
  const root = document.createElement("div");
  // The copy keeps the brand studio's own class so its colours and fonts still apply.
  root.className = "byb byb-print-root";
  const copy = source.cloneNode(true) as HTMLElement;
  root.append(copy);
  for (const details of copy.querySelectorAll("details")) details.open = true;
  for (const dialog of copy.querySelectorAll("dialog")) dialog.remove();
  // Off-screen pictures are loaded lazily; a print needs all of them now.
  const pictures = [...copy.querySelectorAll("img")];
  for (const picture of pictures) picture.loading = "eager";
  const page = document.createElement("style");
  page.textContent = `@page { size: ${pageSize[orientation]}; margin: 11mm; }`;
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
