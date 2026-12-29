import { describe, it, expect } from 'vitest';
import { pageWords } from './pageWords';

const read = (body: string) => pageWords(new DOMParser().parseFromString(`<body>${body}</body>`, 'text/html'));

describe('pageWords', () => {
  it('lists headings with their level, text and image descriptions in page order', () => {
    expect(
      read(`<div>Station closed Monday</div>
        <main><h1>Contact\n us</h1><img src="/a" alt="Engine 1"><p>Call <a href="/x">the station</a>.</p>
        <h2>Address</h2><address>100 Main Street</address></main>`)
    ).toEqual([
      { text: 'Station closed Monday', level: undefined },
      { text: 'Contact us', level: 1 },
      { text: 'Image: Engine 1', level: undefined },
      { text: 'Call the station.', level: undefined },
      { text: 'Address', level: 2 },
      { text: '100 Main Street', level: undefined },
    ]);
  });

  it('leaves out what the page does not say: decoration, styles and hidden parts', () => {
    expect(
      read(
        '<style>p{}</style><img src="/a" alt=""><svg><title>x</title></svg><p aria-hidden="true">*</p><p hidden>no</p><p>Yes</p>'
      )
    ).toEqual([{ text: 'Yes', level: undefined }]);
  });

  it('reads a closed menu as its button, and leaves out a decoration inside a line', () => {
    expect(
      read(
        '<details><summary>Menu</summary><ul><li>About</li></ul></details><p>May 4<span aria-hidden="true"> *</span></p>'
      )
    ).toEqual([
      { text: 'Menu', level: undefined },
      { text: 'May 4', level: undefined },
    ]);
  });
});
