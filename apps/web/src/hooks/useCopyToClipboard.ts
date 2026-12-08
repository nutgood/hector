import { useEffect, useRef, useState } from 'react';

const COPIED_RESET_MS = 2000;

export function useCopyToClipboard() {
  const [isCopied, setIsCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copyToClipboard = (text: string) => {
    void navigator.clipboard.writeText(text).then(
      () => {
        setIsCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setIsCopied(false), COPIED_RESET_MS);
      },
      () => setIsCopied(false),
    );
  };

  return { copyToClipboard, isCopied };
}
