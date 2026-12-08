import { expect, test } from 'bun:test';
import { thumbnailFields } from './engine';

const small = { mediaType: 'image/jpeg', data: '/9j/AAAA' };
const limit = { mediaType: 'image/png', data: 'A'.repeat(273_068) };
const large = { mediaType: 'image/png', data: 'A'.repeat(273_072) };

const cases: Record<string, [Parameters<typeof thumbnailFields>[0], ReturnType<typeof thumbnailFields>]> = {
  'no images': [undefined, {}],
  'an empty list': [[], {}],
  'a small image becomes the thumbnail': [[small, large], { thumbnail: { mediaType: 'image/jpeg', data: '/9j/AAAA' } }],
  'an image just under 200 KB is kept': [[limit], { thumbnail: { mediaType: 'image/png', data: limit.data } }],
  'an image over 200 KB is flagged instead of stored': [[large], { thumbnailOmitted: true }],
  'an unknown media type is flagged': [[{ mediaType: 'image/tiff', data: 'AAAA' }], { thumbnailOmitted: true }],
};

for (const [name, [images, expected]] of Object.entries(cases)) {
  test(`thumbnail fields for ${name}`, () => {
    expect(thumbnailFields(images)).toEqual(expected);
  });
}
