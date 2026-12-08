import { useEffect, useState } from 'react';
import { Text } from './text';
import type { TypeVariant } from './theme';

export interface EllipsisProps {
  color?: string;
  variant?: TypeVariant;
}

export function Ellipsis({ color, variant = 'monoStrong' }: EllipsisProps) {
  const [dots, setDots] = useState(1);

  useEffect(() => {
    const id = setInterval(() => setDots((current) => (current % 3) + 1), 360);
    return () => clearInterval(id);
  }, []);

  return (
    <Text variant={variant} style={color === undefined ? undefined : { color }} accessibilityLabel="Loading">
      {'.'.repeat(dots)}
      <Text variant={variant} style={{ color: 'transparent' }}>
        {'.'.repeat(3 - dots)}
      </Text>
    </Text>
  );
}
