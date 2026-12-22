import { dialog, h, button } from './dom.ts';

const KEY = 'tandem-screen:shortcuts';

// A single-letter shortcut can fire by accident with speech input, so it can be turned off
// (WCAG 2.1.4 Character Key Shortcuts).
export const shortcutsOn = () => localStorage.getItem(KEY) !== 'off';

const KEYS: [string, string][] = [
  ['I', 'Include'],
  ['M', 'Maybe'],
  ['1 to 9', 'Exclude with that reason'],
  ['E', 'Exclude: then a number for the reason, or E again for none'],
  ['U', 'Undo the last decision'],
  ['N', 'Write a note; Esc goes back to the record'],
  ['J or →', 'Next record'],
  ['K or ←', 'Previous record'],
  ['Space', 'Scroll down'],
  ['?', 'This list'],
];

export function shortcutsDialog(changed: () => void) {
  dialog('Keyboard', (close) => {
    const box = h('input', { type: 'checkbox', checked: shortcutsOn() });
    box.addEventListener('change', () => {
      localStorage.setItem(KEY, box.checked ? 'on' : 'off');
      changed();
    });
    return [
      h(
        'dl',
        { class: 'keys' },
        ...KEYS.map(([key, what]) =>
          h('div', {}, h('dt', {}, h('kbd', {}, key)), h('dd', {}, what)),
        ),
      ),
      h('label', { class: 'check' }, box, 'Use single-key shortcuts'),
      h('div', { class: 'actions' }, button('Close', close, { class: 'primary' })),
    ];
  });
}
