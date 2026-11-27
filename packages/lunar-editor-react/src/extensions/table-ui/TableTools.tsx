import { WtIcon } from '@mache-hangar/components/react';
import { forwardRef, useRef, useId, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useTableOverlay } from './useTableOverlay';
import { CellProperties, TableProperties } from './TableProperties';
import { TablePopup } from './TablePopup';
import type { TableAction, TableCommand, TableState } from '../table/commands';

export type TableUiProps = {
  state: TableState;
  disabled?: boolean;
  onCommand: (command: TableCommand) => void;
};
export type TableToolbarProps = TableUiProps & { rootRef: RefObject<HTMLElement | null> };
type Props = TableUiProps;

export function InsertTableButton({ state, disabled = false, onCommand }: Props) {
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState({ rows: '3', columns: '3' });
  const [hover, setHover] = useState({ rows: 0, columns: 0 });
  const insert = (rows: number, columns: number) => {
    onCommand({ action: 'insert', rows, columns });
    setOpen(false);
  };
  return (
    <TablePopup
      label="Insert table dimensions"
      align="end"
      open={open && !disabled && state.available}
      onOpenChange={setOpen}
      trigger={props => (
        <button
          {...props}
          className="lunar-table-button"
          type="button"
          disabled={disabled || !state.available}
          title="Insert table"
          aria-label="Insert table"
          onMouseDown={e => e.preventDefault()}
        >
          <WtIcon name="table" size="18" />
        </button>
      )}
    >
      <div className="lunar-table-picker">
        <strong>Insert table</strong>
        <span className="lunar-table-picker__dimensions" aria-live="polite">
          {hover.columns || size.columns} × {hover.rows || size.rows}
        </span>
        <div className="lunar-table-picker__grid" onMouseLeave={() => setHover({ rows: 0, columns: 0 })}>
          {Array.from({ length: 64 }, (_, i) => {
            const rows = Math.floor(i / 8) + 1,
              columns = (i % 8) + 1;
            return (
              <button
                key={i}
                type="button"
                aria-label={`Insert ${rows} rows and ${columns} columns`}
                className={rows <= hover.rows && columns <= hover.columns ? 'lunar-table-picker__cell is-active' : 'lunar-table-picker__cell'}
                onFocus={() => setHover({ rows, columns })}
                onMouseEnter={() => setHover({ rows, columns })}
                onMouseDown={e => e.preventDefault()}
                onClick={() => insert(rows, columns)}
              />
            );
          })}
        </div>
        <form
          className="lunar-table-picker__custom"
          onSubmit={e => {
            e.preventDefault();
            insert(Number(size.rows), Number(size.columns));
          }}
        >
          <label>
            Rows
            <input type="number" min="1" max="50" required value={size.rows} onChange={e => setSize({ ...size, rows: e.target.value })} />
          </label>
          <label>
            Columns
            <input type="number" min="1" max="50" required value={size.columns} onChange={e => setSize({ ...size, columns: e.target.value })} />
          </label>
          <button type="submit">Insert</button>
        </form>
      </div>
    </TablePopup>
  );
}

type ToolButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  icon: string;
  dropdown?: boolean;
  settingsBadge?: boolean;
  cellIndicator?: boolean;
};
const ToolButton = forwardRef<HTMLButtonElement, ToolButtonProps>(function ToolButton({ label, icon, dropdown, settingsBadge, cellIndicator, onMouseDown, ...props }, ref) {
  return (
    <button
      {...props}
      ref={ref}
      type="button"
      className="lunar-table-button lunar-table-toolbar__tool"
      title={label}
      aria-label={label}
      onMouseDown={event => {
        event.preventDefault();
        onMouseDown?.(event);
      }}
    >
      <span className={`lunar-table-toolbar__icon${cellIndicator ? ' lunar-table-toolbar__icon--cell' : ''}`} aria-hidden="true">
        <WtIcon name={icon} size="19" />
        {settingsBadge ? <WtIcon className="lunar-table-toolbar__property-mark" name="settings" size="10" /> : null}
      </span>
      {dropdown ? <WtIcon className="lunar-table-toolbar__chevron" name="keyboard_arrow_down" size="12" aria-hidden="true" /> : null}
    </button>
  );
});

type MenuItem = {
  action: TableAction;
  label: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  icon?: string;
};

function TableMenu({ items, onSelect }: { items: (MenuItem | null)[]; onSelect: (action: TableAction) => void }) {
  return (
    <div className="lunar-table-menu" role="group">
      {items.map((item, index) =>
        item ? (
          <button
            key={item.action}
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            className={item.danger ? 'lunar-table-menu__item lunar-table-button--danger' : 'lunar-table-menu__item'}
            tabIndex={-1}
            disabled={item.disabled}
            onMouseDown={event => event.preventDefault()}
            onClick={() => onSelect(item.action)}
          >
            {item.icon ? <WtIcon name={item.icon} size="17" aria-hidden="true" /> : null}
            {item.label}
          </button>
        ) : (
          <div key={index} className="lunar-table-menu__separator" role="separator" />
        ),
      )}
    </div>
  );
}

export function TableToolbar({ state, disabled = false, onCommand, rootRef }: TableToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const overlay = useTableOverlay(rootRef, toolbarRef, state, !disabled);
  if (!overlay) return null;
  return <FloatingTableTools state={state} disabled={disabled} onCommand={onCommand} rootRef={rootRef} toolbarRef={toolbarRef} overlay={overlay} />;
}

function FloatingTableTools({
  state,
  disabled = false,
  onCommand,
  rootRef,
  toolbarRef,
  overlay,
}: Props & {
  rootRef: RefObject<HTMLElement | null>;
  toolbarRef: RefObject<HTMLDivElement | null>;
  overlay: NonNullable<ReturnType<typeof useTableOverlay>>;
}) {
  const helpId = useId();
  const [openPanel, setOpenPanel] = useState<string | null>(null);
  const invalid = disabled || !state.valid || !state.available;
  const cellUnavailable = invalid || !state.inCell;
  const popup = (name: string, blocked = false) => ({
    open: !blocked && openPanel === name,
    onOpenChange: (open: boolean) => setOpenPanel(current => (open ? name : current === name ? null : current)),
  });
  const select = (action: TableAction) => {
    setOpenPanel(null);
    onCommand({ action });
  };
  const menu = (name: string, label: string, icon: string, items: (MenuItem | null)[], hint?: ReactNode) => (
    <TablePopup
      {...popup(name, cellUnavailable)}
      role="menu"
      label={label}
      align="start"
      trigger={props => <ToolButton {...props} label={label} icon={icon} dropdown disabled={cellUnavailable} />}
    >
      {hint}
      <TableMenu items={items} onSelect={select} />
    </TablePopup>
  );
  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !toolbarRef.current?.contains(event.target as Node)) return;
    const buttons = [...toolbarRef.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      const host = rootRef.current;
      const editor = host?.matches('.ProseMirror') ? host : host?.querySelector<HTMLElement>('.ProseMirror');
      editor?.focus({ preventScroll: true });
    } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length;
      buttons[next]?.focus();
    }
  };
  const border = (box: typeof overlay.table, expand = 0) => ({
    left: box.left - overlay.visible.left + 2 - expand,
    top: box.top - overlay.visible.top + 2 - expand,
    width: box.width + expand * 2,
    height: box.height + expand * 2,
  });
  return createPortal(
    <>
      <div
        className="lunar-table-selection"
        aria-hidden="true"
        style={{
          left: overlay.visible.left - 2,
          top: overlay.visible.top - 2,
          width: overlay.visible.width + 4,
          height: overlay.visible.height + 4,
        }}
      >
        <div className="lunar-table-selection__frame" style={border(overlay.table, 2)} />
        {overlay.cell && state.inCell && state.selectedCells === 1 ? <div className="lunar-table-selection__cell" style={border(overlay.cell)} /> : null}
      </div>
      <div
        className="lunar-table-toolbar"
        ref={toolbarRef}
        role="toolbar"
        aria-label="Table tools"
        aria-describedby={helpId}
        data-placement={overlay.placement}
        style={overlay.toolbar}
        onKeyDown={keydown}
      >
        <span id={helpId} className="lunar-table-toolbar__help">
          {state.rows} rows, {state.columns} columns. {state.selectedCells} cells selected. Drag across cells or Shift + click to select cells. Alt + F10 to focus table tools.
        </span>
        {menu('columns', 'Columns', 'table_column', [
          { action: 'header_column', label: state.headerColumn ? 'Remove heading column' : 'Set heading column', checked: state.headerColumn },
          null,
          { action: 'column_before', label: 'Insert column left' },
          { action: 'column_after', label: 'Insert column right' },
          null,
          { action: 'delete_columns', label: 'Delete selected columns', danger: true },
        ])}
        {menu('rows', 'Rows', 'table_row', [
          { action: 'header_row', label: state.headerRow ? 'Remove heading row' : 'Set heading row', checked: state.headerRow },
          null,
          { action: 'row_before', label: 'Insert row above' },
          { action: 'row_after', label: 'Insert row below' },
          null,
          { action: 'delete_rows', label: 'Delete selected rows', danger: true },
        ])}
        {menu(
          'cells',
          'Merge and split cells',
          'merge_cell',
          [
            { action: 'merge', label: 'Merge cells', disabled: !state.canMerge, icon: 'merge_cell' },
            { action: 'split', label: 'Split cell', disabled: !state.canSplit, icon: 'unmerge_cell' },
            null,
            { action: 'clear_cells', label: 'Clear cell contents' },
          ],
          <div className="lunar-table-cell-menu__hint" role="status">
            {state.selectedCells < 2 ? (
              <>
                <strong>Select cells to merge</strong>
                <span>Drag across cells, or hold Shift and click the last cell.</span>
              </>
            ) : (
              <>
                <strong>{state.selectedCells} cells selected</strong>
                {!state.canMerge ? <span>Cells in different table sections cannot be merged.</span> : null}
              </>
            )}
            {!state.canSplit ? <span>Split is available on merged cells.</span> : null}
          </div>,
        )}
        <span className="lunar-table-toolbar__divider" aria-hidden="true" />
        <TablePopup {...popup('table')} label="Table properties" trigger={props => <ToolButton {...props} label="Table properties" icon="table" settingsBadge />}>
          <TableProperties state={state} disabled={disabled || !state.available} onCommand={onCommand} />
        </TablePopup>
        <TablePopup
          {...popup('cell', cellUnavailable)}
          label="Cell properties"
          trigger={props => <ToolButton {...props} label="Cell properties" icon="table" settingsBadge cellIndicator disabled={cellUnavailable} />}
        >
          <CellProperties state={state} disabled={cellUnavailable} onCommand={onCommand} />
        </TablePopup>
        <ToolButton
          label="Table caption"
          icon="tag_title"
          disabled={invalid}
          aria-pressed={state.caption}
          onClick={() => {
            setOpenPanel(null);
            onCommand({ action: 'caption' });
          }}
        />
      </div>
    </>,
    document.body,
  );
}
