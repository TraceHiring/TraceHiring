// Focus after paging (B5P-3): the "Next page" / "Previous page" button is replaced while the page loads, so focus
// would fall to the body. Once the asked-for page (or its error) is shown, focus moves to the page heading, which
// carries tabIndex -1. The first load does not move focus. A list whose heading another component draws passes its ref.
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { Pager } from '../drives/use-pager';

export function usePageFocus<T>(
  pager: Pager<T>,
  heading?: RefObject<HTMLHeadingElement | null>,
): {
  headingRef: RefObject<HTMLHeadingElement | null>;
  next(): void;
  previous(): void;
} {
  const own = useRef<HTMLHeadingElement | null>(null);
  const headingRef = heading ?? own;
  const paged = useRef(false);
  const { next: pagerNext, previous: pagerPrevious, state } = pager;

  useEffect(() => {
    if (state.kind === 'loading' || !paged.current) return;
    paged.current = false;
    headingRef.current?.focus();
  }, [state, headingRef]);

  const next = useCallback(() => {
    paged.current = true;
    pagerNext();
  }, [pagerNext]);
  const previous = useCallback(() => {
    paged.current = true;
    pagerPrevious();
  }, [pagerPrevious]);

  return { headingRef, next, previous };
}
