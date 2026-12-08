import { customType } from 'drizzle-orm/pg-core';

export const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

export const tsvector = customType<{ data: string; driverData: string }>({
  dataType: () => 'tsvector',
});

export const vector = customType<{ data: number[] | null; driverData: string | null; driver: true }>({
  dataType: () => 'vector',
  toDriver: (value) => (value === null ? null : `[${value.join(',')}]`),
  fromDriver: (value) => (value === null ? null : value.slice(1, -1).split(',').map(Number)),
});
