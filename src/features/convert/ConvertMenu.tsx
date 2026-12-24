import { useCallback, useRef, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { MenuGroup, MenuItem, SubMenu } from "../filetree/ContextMenu";
import { PopupMenu } from "../filetree/PopupMenu";
import { FILE_ICONS } from "../icons/fileIcons";
import { CONVERT_KINDS, convertFiles, convertKind } from "./convertFile";

// "Convert to": a new file of another kind, with the originals kept (T-351). In the
// right-click menus of files and freeforms, and as a button in a page's header (T-359).

function ConvertItems({ paths }: { paths: string[] }) {
  const kinds = paths.map(convertKind);
  return CONVERT_KINDS.filter((k) => kinds.some((from) => from && from !== k.kind)).map(
    ({ kind, label }) => (
      <MenuItem
        key={kind}
        label={label}
        icon={FILE_ICONS[kind]}
        onClick={() => void convertFiles(paths, kind)}
      />
    ),
  );
}

export function ConvertMenu({ paths }: { paths: string[] }) {
  if (!paths.some(convertKind)) return null;
  return (
    <SubMenu label="Convert to" icon={ArrowLeftRight}>
      <ConvertItems paths={paths} />
    </SubMenu>
  );
}

/** The header's button for the open file. */
export function ConvertButton({ path }: { path: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setAt(null), []);
  if (!convertKind(path)) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`editor-tool${at ? " active" : ""}`}
        aria-label="Convert to"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        title="Convert: make a note, grid, canvas or freeform from this (it stays as it is)"
        onClick={() => {
          const r = button.current!.getBoundingClientRect();
          setAt(at ? null : { x: r.left, y: r.bottom + 4 });
        }}
      >
        <ArrowLeftRight size={16} />
        <span className="editor-tool-text">Convert</span>
      </button>
      {at && (
        <PopupMenu {...at} label="Convert to" opener={button} close={close}>
          <MenuGroup label="Convert to">
            <ConvertItems paths={[path]} />
          </MenuGroup>
        </PopupMenu>
      )}
    </>
  );
}
