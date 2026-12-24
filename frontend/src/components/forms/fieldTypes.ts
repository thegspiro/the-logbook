/** The field types a form offers, in the order the field editor lists them. */
export const FIELD_TYPES = [
  { value: 'text', label: 'Text', icon: 'Aa' },
  { value: 'textarea', label: 'Text Area', icon: '¶' },
  { value: 'email', label: 'Email', icon: '@' },
  { value: 'phone', label: 'Phone', icon: '☎' },
  { value: 'number', label: 'Number', icon: '#' },
  { value: 'date', label: 'Date', icon: '📅' },
  { value: 'time', label: 'Time', icon: '⏰' },
  { value: 'datetime', label: 'Date & Time', icon: '📆' },
  { value: 'select', label: 'Dropdown', icon: '▾' },
  { value: 'multiselect', label: 'Multi-Select', icon: '☑' },
  { value: 'checkbox', label: 'Checkboxes', icon: '☐' },
  { value: 'radio', label: 'Radio Buttons', icon: '◉' },
  { value: 'member_lookup', label: 'Member Lookup', icon: '👤' },
  { value: 'section_header', label: 'Section Header', icon: '—' },
  { value: 'file', label: 'File Upload', icon: '📎' },
  { value: 'signature', label: 'Signature', icon: '✍' },
];

export const FIELD_WIDTHS = [
  { value: 'full', label: 'Full Width' },
  { value: 'half', label: 'Half Width' },
  { value: 'third', label: 'One Third' },
];

export const fieldTypeLabel = (type: string): string => FIELD_TYPES.find((t) => t.value === type)?.label ?? type;

export const fieldWidthLabel = (width: string): string => FIELD_WIDTHS.find((w) => w.value === width)?.label ?? width;
