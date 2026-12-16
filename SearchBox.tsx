import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Popup } from "./Popup";

type Props = {
  suggest: (query: string) => Promise<string[]>;
  search: (query: string) => void;
};

export function SearchBox({ suggest, search }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [composing, setComposing] = useState(false);
  const [options, setOptions] = useState<string[]>([]);
  const [active, setActive] = useState(-1);
  const term = open && !composing ? query.trim() : "";

  useEffect(() => {
    setOptions([]);
    setActive(-1);
    if (!term) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      // Suggestions are optional. Enter still searches when the service is offline.
      const results = await suggest(term).catch(() => []);
      if (live) setOptions(results);
    }, 220);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term, suggest]);

  const visible = !!term && options.length > 0;
  const selected = visible && active >= 0 ? "suggestion-" + active : undefined;
  useEffect(() => {
    if (selected)
      document.getElementById(selected)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  function submit(text: string) {
    const q = text.trim();
    if (!q || composing) return;
    setQuery(q);
    setOpen(false);
    input.current?.blur();
    search(q);
  }

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        submit((visible && options[active]) || query);
      }}
    >
      <Search />
      <input
        ref={input}
        role="combobox"
        aria-label="搜索歌曲、歌手、专辑、歌单"
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={visible ? "suggestions" : undefined}
        aria-activedescendant={selected}
        placeholder="搜索歌曲、歌手、专辑、歌单"
        autoComplete="off"
        enterKeyHint="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={(e) => {
          if (composing || e.nativeEvent.isComposing) return;
          if (e.key === "Escape" && open) {
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            setOpen(true);
            if (!visible) return;
            e.preventDefault();
            const last = options.length - 1;
            if (e.key === "ArrowDown")
              setActive(active === last ? 0 : active + 1);
            else setActive(active <= 0 ? last : active - 1);
          }
        }}
      />
      <Popup
        open={visible}
        id="suggestions"
        role="listbox"
        aria-label="搜索建议"
        onMouseDown={(e) => e.preventDefault()}
      >
        {options.map((text, i) => {
          const start = text.toLowerCase().indexOf(term.toLowerCase());
          const end = start + term.length;
          return (
            <div
              key={text}
              id={"suggestion-" + i}
              role="option"
              title={text}
              aria-selected={active === i}
              onClick={() => submit(text)}
            >
              <Search />
              <span>
                {start < 0 ? (
                  text
                ) : (
                  <>
                    {text.slice(0, start)}
                    <strong>{text.slice(start, end)}</strong>
                    {text.slice(end)}
                  </>
                )}
              </span>
            </div>
          );
        })}
      </Popup>
    </form>
  );
}
