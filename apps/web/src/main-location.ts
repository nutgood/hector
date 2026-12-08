import { useLocation } from '@tanstack/react-router';
import { useEffect } from 'react';

const MODAL_SECTIONS = ['/settings', '/runners'];

let mainHref = '/';

export function isModalPath(pathname: string): boolean {
  return MODAL_SECTIONS.some((section) => pathname === section || pathname.startsWith(`${section}/`));
}

export function mainLocationHref(): string {
  return mainHref;
}

export function useRememberMainLocation(): void {
  const location = useLocation({ select: (current) => ({ pathname: current.pathname, href: current.href }) });
  useEffect(() => {
    if (!isModalPath(location.pathname)) mainHref = location.href;
  }, [location.pathname, location.href]);
}
