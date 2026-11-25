#!/usr/bin/env python3
"""Builds icons/ and icons.js from the material-icon-theme npm package (MIT).

  npm pack material-icon-theme && tar xzf material-icon-theme-*.tgz
  python3 mods/saved-files/icons.py <path to the extracted package/>
"""
import json, shutil, sys
from pathlib import Path

pkg = Path(sys.argv[1])
here = Path(__file__).parent
theme = json.loads((pkg / "dist/material-icons.json").read_text())

# VS Code picks these by language, which the theme names but doesn't map to extensions.
LANGUAGES = {
    "javascript": "js mjs cjs", "javascriptreact": "jsx", "typescript": "ts mts cts", "typescriptreact": "tsx",
    "python": "py pyw", "ruby": "rb rake gemspec", "go": "go", "rust": "rs", "java": "java", "c": "c",
    "cpp": "cpp cc cxx hpp hh hxx", "csharp": "cs", "php": "php", "swift": "swift", "dart": "dart",
    "json": "json", "jsonc": "jsonc", "json5": "json5", "jsonl": "jsonl", "yaml": "yaml yml", "toml": "toml",
    "xml": "xml", "html": "html htm", "css": "css", "scss": "scss", "sass": "sass", "less": "less",
    "markdown": "md markdown", "shellscript": "sh bash zsh fish", "powershell": "ps1 psm1", "bat": "bat cmd",
    "sql": "sql", "lua": "lua", "perl": "pl pm", "r": "r", "elixir": "ex exs", "erlang": "erl hrl",
    "haskell": "hs", "scala": "scala sc", "clojure": "clj cljs cljc edn", "groovy": "groovy gradle",
    "makefile": "mk", "dockerfile": "dockerfile", "ini": "ini cfg conf", "properties": "properties",
    "plaintext": "txt", "log": "log", "csv": "csv", "tsv": "tsv", "diff": "diff patch", "graphql": "graphql gql",
    "vue": "vue", "svelte": "svelte", "svg": "svg", "pdf": "pdf", "objective-c": "m", "objective-cpp": "mm",
    "julia": "jl", "nix": "nix", "tex": "tex", "latex": "ltx", "terraform": "tf tfvars", "proto": "proto",
    "coffeescript": "coffee", "elm": "elm", "fsharp": "fs fsx", "vb": "vb", "zig": "zig",
}

def icon(name):
    return name if name in theme["iconDefinitions"] else None

ext = {k: v for k, v in theme["fileExtensions"].items()}
for lang, exts in LANGUAGES.items():
    target = theme["languageIds"].get(lang)
    for e in exts.split():
        if target and e not in ext:
            ext[e] = target

maps = {
    "file": theme["file"], "folder": theme["folder"], "folderOpen": theme["folderExpanded"],
    "ext": ext, "names": theme["fileNames"],
    "folders": theme["folderNames"], "foldersOpen": theme["folderNamesExpanded"],
}
used = {maps["file"], maps["folder"], maps["folderOpen"]}
for key in ("ext", "names", "folders", "foldersOpen"):
    maps[key] = {k: v for k, v in maps[key].items() if icon(v)}
    used |= set(maps[key].values())

out = here / "icons"
shutil.rmtree(out, ignore_errors=True)
out.mkdir()
for name in sorted(used):
    src = (pkg / "dist" / theme["iconDefinitions"][name]["iconPath"]).resolve()
    if src.exists():
        shutil.copy(src, out / f"{name}.svg")
shutil.copy(pkg / "LICENSE", out / "LICENSE")

(here / "icons.js").write_text(
    "// Material Icon Theme (MIT, icons/LICENSE): which icon a file or folder gets. Written by icons.py.\n"
    f"export const ICONS = {json.dumps(maps, separators=(',', ':'))};\n"
)
print(f"{len(list(out.glob('*.svg')))} icons")
