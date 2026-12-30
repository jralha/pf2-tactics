type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/** Create an element. Props starting with "on" become listeners; the rest are properties or attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key in node && key !== 'style') (node as unknown as Props)[key] = value;
    else node.setAttribute(key, String(value));
  }
  node.append(...children.flat().filter((c): c is Node | string | number => c !== null && c !== undefined && c !== false).map(c => (typeof c === 'number' ? String(c) : c)));
  return node;
}

/** The action-cost diamonds used across the interface. */
export function pips(cost: number, spent = 0): HTMLElement {
  const label = cost === 0 ? 'Free action' : `${cost} action${cost === 1 ? '' : 's'}`;
  if (cost === 0 && spent === 0) return h('span', { className: 'pips free', title: label, ariaLabel: label }, h('i'));
  return h('span', { className: 'pips', title: label, ariaLabel: label }, Array.from({ length: cost + spent }, (_, i) => h('i', { className: i < cost ? '' : 'spent' })));
}
