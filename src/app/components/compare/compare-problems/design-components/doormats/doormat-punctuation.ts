const TRAILING_DOORMAT_PUNCTUATION = /\s*[.:;?!,\u2026]+\s*$/u;
const DOORMAT_EXCLUDED_TEXT_SELECTOR = '.label, .badge, [class*="label-"], [class*="badge-"], .wb-fieldflow';

export function cleanDoormatElementTrailingPunctuation(element: Element): number {
  const textNodes: Text[] = [];
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const textNode = node as Text;
    if (!textNode.parentElement?.closest(DOORMAT_EXCLUDED_TEXT_SELECTOR)) textNodes.push(textNode);
    node = walker.nextNode();
  }

  for (let index = textNodes.length - 1; index >= 0; index -= 1) {
    const textNode = textNodes[index];
    if (!textNode.data.trim()) continue;
    const cleaned = textNode.data.replace(TRAILING_DOORMAT_PUNCTUATION, '');
    if (cleaned === textNode.data) return 0;
    textNode.data = cleaned;
    return 1;
  }
  return 0;
}

export function cleanAllDoormatTrailingPunctuation(root: ParentNode): number {
  const descriptions = new Set<Element>();
  let cleaned = 0;
  Array.from(root.querySelectorAll<HTMLAnchorElement>('.gc-srvinfo h2 a[href], .gc-srvinfo h3 a[href]')).forEach((link) => {
    cleaned += cleanDoormatElementTrailingPunctuation(link);
    const item = findDoormatItem(link);
    const description = item?.querySelector('p');
    if (description) descriptions.add(description);
  });
  descriptions.forEach((description) => {
    cleaned += cleanDoormatElementTrailingPunctuation(description);
  });
  return cleaned;
}

function findDoormatItem(link: HTMLAnchorElement): Element | null {
  const section = link.closest('.gc-srvinfo');
  if (!section) return null;
  let current: Element | null = link.parentElement;
  while (current && current !== section) {
    if (current.querySelector('p')) return current;
    current = current.parentElement;
  }
  return section.querySelector('p') ? section : null;
}
