"use client";
export function WorkspaceTabs<T extends string>({ label, value, items, onChange }: {
  label: string;
  value: T;
  items: { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
}) {
  return <div className="om-workspace-tabs" role="tablist" aria-label={label}>
    {items.map((item, index) => <button key={item.value} type="button" role="tab" data-guide-tab={item.value}
      aria-selected={value === item.value} tabIndex={value === item.value ? 0 : -1}
      onClick={() => onChange(item.value)} onKeyDown={event => {
        let next: number;
        if (event.key === "ArrowRight") next = (index + 1) % items.length;
        else if (event.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = items.length - 1;
        else return;
        event.preventDefault();
        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
        onChange(items[next].value);
      }}><span>{item.label}</span>{item.count === undefined ? null : <>{" "}<span className="om-workspace-tab-count">{item.count}</span></>}</button>)}
  </div>;
}
