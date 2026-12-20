import { useEffect, useRef } from 'react';

// React 18 doesn't have useImperativeHandle built-in for refs
// This provides a simple forwarded ref pattern
export function useForwardedRef<T>(ref: React.Ref<T> | undefined) {
  const internalRef = useRef<T>(null);
  useEffect(() => {
    if (ref) {
      (ref as React.MutableRefObject<T>).current = internalRef.current;
    }
  }, [ref]);
  return internalRef;
}
