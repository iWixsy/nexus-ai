import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

export interface RouteLocation {
  pathname: string;
  search: string;
  searchParams: URLSearchParams;
}

interface PendingTransition {
  targetHref: string;
  replace: boolean;
}

interface UnsavedBlockerInfo {
  isDirty: boolean;
  reason: string;
}

interface RouterContextValue {
  location: RouteLocation;
  navigate: (to: string, options?: { replace?: boolean; bypassGuard?: boolean }) => void;
  setSearchParams: (
    updater: Record<string, string | null | undefined>,
    options?: { replace?: boolean },
  ) => void;
  blocker: UnsavedBlockerInfo;
  setBlocker: (info: UnsavedBlockerInfo) => void;
  pendingTransition: PendingTransition | null;
  confirmPendingTransition: () => void;
  cancelPendingTransition: () => void;
}

const RouterContext = createContext<RouterContextValue | null>(null);

function readWindowLocation(): RouteLocation {
  const pathname = window.location.pathname || '/';
  const search = window.location.search || '';
  return {
    pathname: pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname,
    search,
    searchParams: new URLSearchParams(search),
  };
}

function normalizeHref(to: string): { pathname: string; search: string; fullHref: string } {
  const url = new URL(to, window.location.origin);
  const rawPath = url.pathname || '/';
  const pathname =
    rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  const search = url.search || '';
  return {
    pathname,
    search,
    fullHref: `${pathname}${search}`,
  };
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [location, setLocation] = useState<RouteLocation>(() => readWindowLocation());
  const [blocker, setBlockerState] = useState<UnsavedBlockerInfo>({
    isDirty: false,
    reason: '',
  });
  const [pendingTransition, setPendingTransition] = useState<PendingTransition | null>(null);

  const blockerRef = useRef<UnsavedBlockerInfo>(blocker);
  blockerRef.current = blocker;

  const committedHrefRef = useRef<string>(
    `${location.pathname}${location.search}`,
  );

  const commitNavigation = useCallback((targetHref: string, replace: boolean) => {
    const normalized = normalizeHref(targetHref);
    if (replace) {
      window.history.replaceState(null, '', normalized.fullHref);
    } else {
      window.history.pushState(null, '', normalized.fullHref);
    }
    committedHrefRef.current = normalized.fullHref;
    const nextLoc = readWindowLocation();
    setLocation(nextLoc);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const navigate = useCallback(
    (to: string, options?: { replace?: boolean; bypassGuard?: boolean }) => {
      const normalized = normalizeHref(to);
      const currentHref = `${window.location.pathname}${window.location.search}`;
      if (normalized.fullHref === currentHref) {
        return;
      }

      if (blockerRef.current.isDirty && !options?.bypassGuard) {
        setPendingTransition({
          targetHref: normalized.fullHref,
          replace: Boolean(options?.replace),
        });
        return;
      }

      commitNavigation(normalized.fullHref, Boolean(options?.replace));
    },
    [commitNavigation],
  );

  const setSearchParams = useCallback(
    (
      updater: Record<string, string | null | undefined>,
      options?: { replace?: boolean },
    ) => {
      const params = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(updater)) {
        if (v === null || v === undefined || v === '') {
          params.delete(k);
        } else {
          params.set(k, v);
        }
      }
      const qs = params.toString();
      const target = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
      commitNavigation(target, options?.replace ?? true);
    },
    [commitNavigation],
  );

  useEffect(() => {
    const handlePopState = () => {
      const attempted = `${window.location.pathname}${window.location.search}`;
      if (blockerRef.current.isDirty && attempted !== committedHrefRef.current) {
        // Restore browser URL to current committed location until user confirms
        window.history.pushState(null, '', committedHrefRef.current);
        setPendingTransition({
          targetHref: attempted,
          replace: false,
        });
        return;
      }
      committedHrefRef.current = attempted;
      setLocation(readWindowLocation());
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!blocker.isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = blocker.reason || 'Kaydedilmemiş değişiklikleriniz var.';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [blocker.isDirty, blocker.reason]);

  const setBlocker = useCallback((info: UnsavedBlockerInfo) => {
    setBlockerState((prev) => {
      if (prev.isDirty === info.isDirty && prev.reason === info.reason) return prev;
      return info;
    });
  }, []);

  const confirmPendingTransition = useCallback(() => {
    if (!pendingTransition) return;
    const target = pendingTransition;
    setPendingTransition(null);
    setBlockerState({ isDirty: false, reason: '' });
    blockerRef.current = { isDirty: false, reason: '' };
    commitNavigation(target.targetHref, target.replace);
  }, [commitNavigation, pendingTransition]);

  const cancelPendingTransition = useCallback(() => {
    setPendingTransition(null);
  }, []);

  const value = useMemo<RouterContextValue>(
    () => ({
      location,
      navigate,
      setSearchParams,
      blocker,
      setBlocker,
      pendingTransition,
      confirmPendingTransition,
      cancelPendingTransition,
    }),
    [
      location,
      navigate,
      setSearchParams,
      blocker,
      setBlocker,
      pendingTransition,
      confirmPendingTransition,
      cancelPendingTransition,
    ],
  );

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterContextValue {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error('useRouter must be used inside RouterProvider');
  }
  return ctx;
}

export function useUnsavedChangesGuard(isDirty: boolean, reason: string): void {
  const { setBlocker } = useRouter();

  useEffect(() => {
    setBlocker({ isDirty, reason });
    return () => {
      setBlocker({ isDirty: false, reason: '' });
    };
  }, [isDirty, reason, setBlocker]);
}

export interface LinkProps extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
  replace?: boolean;
}

export function Link({ to, replace, onClick, children, ...rest }: LinkProps) {
  const { navigate } = useRouter();

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey
    ) {
      return;
    }
    event.preventDefault();
    navigate(to, { replace });
  };

  return (
    <a href={to} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
