import { describe, expect, it } from 'vitest';
import { cn } from './utils';

describe('Tailwind CSS 4 class merging', () => {
  it('resolves v4 text and inset shadows without retaining conflicting utilities', () => {
    expect(cn('text-shadow-sm', 'text-shadow-lg')).toBe('text-shadow-lg');
    expect(cn('inset-shadow-sm', 'inset-shadow-lg')).toBe('inset-shadow-lg');
  });

  it('retains independent variants and resolves v4 size shorthand', () => {
    expect(cn('size-4', 'size-6', 'hover:size-8')).toBe('size-6 hover:size-8');
  });
});
