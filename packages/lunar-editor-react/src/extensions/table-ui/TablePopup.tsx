import { useCallback, useEffect, useId, useLayoutEffect, useRef, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';

type Align = 'start' | 'center' | 'end';
type TriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & { ref: Ref<HTMLButtonElement> };
type Props = {
  label: string;
  role?: 'menu' | 'dialog';
  align?: Align;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: (props: TriggerProps) => ReactNode;
  children: ReactNode;
};

const menuItem = '[role^="menuitem"]:not(:disabled)';
const dialogControl = 'button:not(:disabled), input:not(:disabled), select:not(:disabled)';

export function TablePopup({ label, role = 'dialog', align = 'center', open, onOpenChange, trigger, children }: Props) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<'first' | 'last' | null>(null);

  const position = useCallback(() => {
    const button = triggerRef.current;
    const panel = panelRef.current;
    if (!button || !panel) return;
    const anchor = button.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const viewport = panel.ownerDocument.documentElement;
    const margin = 8;
    const gap = 6;
    const alignedLeft = align === 'end' ? anchor.right - width : align === 'start' ? anchor.left : anchor.left + (anchor.width - width) / 2;
    const below = viewport.clientHeight - anchor.bottom;
    const alignedTop = below >= height + gap + margin || below >= anchor.top ? anchor.bottom + gap : anchor.top - height - gap;
    panel.style.left = `${Math.max(margin, Math.min(alignedLeft, viewport.clientWidth - width - margin))}px`;
    panel.style.top = `${Math.max(margin, Math.min(alignedTop, viewport.clientHeight - height - margin))}px`;
  }, [align]);

  // The floating toolbar can move when its editor scrolls or the table size changes.
  useLayoutEffect(() => {
    if (!open) return;
    position();
    const panel = panelRef.current;
    if (!panel || !pendingFocus.current) return;
    const controls = panel.querySelectorAll<HTMLElement>(role === 'menu' ? menuItem : dialogControl);
    const control = pendingFocus.current === 'last' ? controls[controls.length - 1] : controls[0];
    pendingFocus.current = null;
    (control ?? panel).focus({ preventScroll: true });
  });

  useEffect(() => {
    const button = triggerRef.current;
    const panel = panelRef.current;
    if (!open || !button || !panel) return;
    const doc = button.ownerDocument;
    const win = doc.defaultView;
    const pointerdown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!button.contains(target) && !panel.contains(target)) onOpenChange(false);
    };
    const keydown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onOpenChange(false);
      if (panel.contains(doc.activeElement)) button.focus({ preventScroll: true });
    };
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    observer.observe(button);
    doc.addEventListener('pointerdown', pointerdown, true);
    doc.addEventListener('keydown', keydown, true);
    doc.addEventListener('scroll', position, true);
    win?.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      doc.removeEventListener('pointerdown', pointerdown, true);
      doc.removeEventListener('keydown', keydown, true);
      doc.removeEventListener('scroll', position, true);
      win?.removeEventListener('resize', position);
    };
  }, [open, onOpenChange, position]);

  const menuKeydown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      triggerRef.current?.focus({ preventScroll: true });
      onOpenChange(false);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(menuItem)];
    if (!items.length) return;
    const index = items.indexOf(event.target as HTMLButtonElement);
    const last = items.length - 1;
    const nextUp = index <= 0 ? last : index - 1;
    const nextDown = index < last ? index + 1 : 0;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last : event.key === 'ArrowUp' ? nextUp : nextDown;
    items[next]?.focus();
  };

  return (
    <>
      {trigger({
        'ref': triggerRef,
        'aria-haspopup': role,
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        'onClick': event => {
          pendingFocus.current = !open && event.detail === 0 ? 'first' : null;
          onOpenChange(!open);
        },
        'onKeyDown': event => {
          if (role !== 'menu' || open || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
          event.preventDefault();
          pendingFocus.current = event.key === 'ArrowUp' ? 'last' : 'first';
          onOpenChange(true);
        },
      })}
      {open
        ? createPortal(
            <div
              id={id}
              ref={panelRef}
              role={role}
              aria-label={label}
              tabIndex={-1}
              className={`lunar-table-popover lunar-table-popover--${role}`}
              onKeyDown={role === 'menu' ? menuKeydown : undefined}
            >
              {children}
            </div>,
            triggerRef.current?.ownerDocument.body ?? document.body,
          )
        : null}
    </>
  );
}
