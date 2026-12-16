import { useImperativeHandle, useLayoutEffect, useRef, useState } from "react";

// Keep the last committed content for the exit transition only. The caller
// closes immediately, so keyboard handling, polling and focus stay in sync.
export function Popup({
  open, children, ref, ...props
}: React.ComponentPropsWithRef<"div"> & { open: boolean }) {
  const node = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const contents = useRef<React.ReactNode>(null);
  useImperativeHandle(ref, () => node.current!, [open, mounted]);
  useLayoutEffect(() => {
    if (open) {
      contents.current = children;
      if (!mounted) setMounted(true);
    }
  }, [open, children, mounted]);
  useLayoutEffect(() => {
    if (open || !node.current) return;
    let canceled = false;
    const finish = () => {
      if (canceled) return;
      contents.current = null;
      setMounted(false);
    };
    const transitions = node.current.getAnimations();
    if (transitions.length) {
      void Promise.allSettled(transitions.map((a) => a.finished)).then(finish);
    } else finish();
    return () => { canceled = true; };
  }, [open]);

  if (!open && !mounted) return null;
  return (
    <div {...props} ref={node} inert={!open} aria-hidden={!open || undefined} data-popup="">
      {open ? children : contents.current}
    </div>
  );
}
