type Child = Node | string | number | null | undefined | false;

type Props = Partial<
  Record<string, string | number | boolean | null | ((event: Event) => unknown)>
>;

/** Builds an element. Children are only ever nodes or text, never markup. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else if (value !== false && value !== null && value !== undefined)
      el.setAttribute(key, String(value));
  }
  add(el, ...children);
  return el;
}

export function add(el: Element, ...children: Child[]) {
  for (const c of children)
    if (c !== null && c !== undefined && c !== false)
      el.append(typeof c === 'number' ? String(c) : c);
}

/**
 * Ignores a second click or Enter while the first one is still being carried out. With `stay`, a
 * successful action (one that resolves to true) is never repeated, because the page is on its way out.
 */
export function guard(action: () => unknown, stay = false): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    let result: unknown;
    try {
      result = await action();
    } finally {
      running = stay && result === true;
    }
  };
}

export const button = (label: Child, onclick: () => unknown, props: Props = {}) =>
  h('button', { type: 'button', onclick: guard(onclick), ...props }, label);

export function onSubmit(action: () => unknown, stay = false): (event: Event) => void {
  const run = guard(action, stay);
  return (event) => {
    event.preventDefault();
    void run();
  };
}

export const plural = (n: number, one: string, many = one + 's') =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

export const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export function download(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const fileName = (title: string, suffix: string) =>
  `${
    title
      .normalize('NFKD')
      .replace(/[^\w]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .toLowerCase() || 'review'
  }-${suffix}`;

/** A modal dialog. `build` gets a close function and returns the content. */
export function dialog(title: string, build: (close: () => void) => Node[]): HTMLDialogElement {
  const before = document.activeElement;
  const el = h('dialog', { 'aria-label': title });
  add(el, h('h2', {}, title), ...build(() => el.close()));
  el.addEventListener('close', () => {
    el.remove();
    if (before instanceof HTMLElement && before.isConnected) before.focus();
  });
  document.body.append(el);
  el.showModal();
  return el;
}
