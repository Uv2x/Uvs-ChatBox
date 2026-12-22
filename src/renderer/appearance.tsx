import { useEffect, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import { THEMES, themeById } from './themes';
import { inkOn } from '../shared/contrast';
import type { AppSettings, UiModes } from '../shared/types';

/** CSS variables the last theme (+ custom colours) set on :root. */
const appliedVars = new Set<string>();

/** Applies the selected theme's CSS variables + custom background to :root. */
export function useAppearance(appearance: AppSettings['appearance']) {
  useEffect(() => {
    const theme = themeById(appearance.theme);
    const root = document.documentElement;
    // Custom-theme overlay: if the user has tweaked any colors via the
    // Theme tab's editor, apply them ON TOP of the base theme. Lets them
    // tint an existing preset without recreating every variable from
    // scratch.
    const vars: Record<string, string> = { ...theme.vars };
    for (const [k, v] of Object.entries(appearance.customColors ?? {})) {
      if (v) vars[k] = v;
    }
    // Text on accent buttons: the theme's own ink, unless there is none or the
    // user picked another accent colour.
    const accent = vars['--accent'];
    if (accent && (!vars['--accent-ink'] || accent !== theme.vars['--accent'])) {
      vars['--accent-ink'] = inkOn(accent);
    }
    // Drop variables only the previous theme set (e.g. Noir's --font-display),
    // so they fall back to the stylesheet defaults instead of leaking across.
    for (const k of appliedVars) {
      if (!(k in vars)) root.style.removeProperty(k);
    }
    appliedVars.clear();
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
      appliedVars.add(k);
    }

    // Custom user CSS — injected (or refreshed) via a stable <style id="uvs-user-css">
    // tag at the end of <head>. Removing the rule is just emptying the
    // tag's text; we don't delete it so subsequent edits stay cheap.
    const STYLE_ID = 'uvs-user-css';
    let styleEl = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      document.head.appendChild(styleEl);
    }
    // Hard cap so a malformed settings.json import can't ship megabytes
    // of CSS into the DOM. 200 KB is generous for hand-written overrides.
    const css = (appearance.customCss ?? '').slice(0, 200_000);
    if (styleEl.textContent !== css) styleEl.textContent = css;

    root.dataset.themeDark = theme.dark ? '1' : '0';
    // Lets a theme carry its own stylesheet (maison.css keys off this).
    root.dataset.theme = theme.id;

    // Background layer is a fixed element we create once.
    let bg = document.getElementById('app-bg') as HTMLDivElement | null;
    if (!bg) {
      bg = document.createElement('div');
      bg.id = 'app-bg';
      document.body.prepend(bg);
    }
    if (appearance.backgroundData) {
      bg.style.backgroundImage = `url(${appearance.backgroundData})`;
      bg.style.opacity = String(appearance.backgroundOpacity);
      bg.style.filter = `blur(${appearance.backgroundBlur}px)`;
      bg.style.display = 'block';
    } else {
      bg.style.display = 'none';
    }
  }, [appearance]);
}

/**
 * Applies UI/launch modes (spec §1/§9) as data-attributes on <html>, which
 * the stylesheet keys off: OLED, acrylic, compact, minimal, and the
 * desktop/vr layout variant. Keeping these as attributes means zero per-mode
 * component branching — it's all CSS.
 */
export function useUiModes(ui: UiModes) {
  useEffect(() => {
    const r = document.documentElement;
    r.dataset.mode = ui.launchMode; // 'desktop' | 'vr'
    r.dataset.compact = ui.compact ? '1' : '0';
    r.dataset.oled = ui.oled ? '1' : '0';
    r.dataset.acrylic = ui.acrylic ? '1' : '0';
    r.dataset.minimal = ui.minimalUi ? '1' : '0';
    r.dataset.aurora = ui.auroraMotion === false ? 'still' : 'drift';
  }, [ui]);
}

/** Grid of theme swatches. `lux` (Maison) marks the chosen one with a tick. */
export function ThemePicker(props: {
  current: string;
  onPick: (id: string) => void;
  lux?: boolean;
}) {
  const currentId = themeById(props.current).id;
  return (
    <div className="theme-grid" role="radiogroup" aria-label="Theme">
      {THEMES.map((t) => (
        <button
          key={t.id}
          className={`theme-card ${currentId === t.id ? 'on' : ''}`}
          onClick={() => props.onPick(t.id)}
          title={t.name}
          role="radio"
          aria-checked={currentId === t.id}
        >
          <div
            className="theme-swatch"
            style={
              {
                '--sw-1': t.preview[0],
                '--sw-2': t.preview[1],
                '--sw-3': t.preview[2],
              } as CSSProperties
            }
          >
            {t.preview.map((c, i) => (
              <span key={i} style={{ background: c }} />
            ))}
          </div>
          <span className="theme-name">{t.name}</span>
          {props.lux && currentId === t.id && (
            <Check className="theme-tick" size={15} strokeWidth={1.75} aria-hidden />
          )}
        </button>
      ))}
    </div>
  );
}

/** Free-form CSS injected after the bundled styles, with a reset. */
export function CustomCssEditor(props: {
  appearance: AppSettings['appearance'];
  onChange: (patch: Partial<AppSettings['appearance']>) => void;
}) {
  const css = props.appearance.customCss ?? '';
  return (
    <>
      <textarea
        className="msg-input mono"
        style={{ height: 160, fontSize: 12 }}
        placeholder=".phrase-btn { border-radius: 0; }"
        value={css}
        onChange={(e) => props.onChange({ customCss: e.target.value })}
      />
      <div className="row mt">
        <button
          className="btn ghost"
          disabled={!css}
          onClick={() => props.onChange({ customCss: '' })}
        >
          Reset CSS
        </button>
        <span className="small muted">{css.length} chars</span>
      </div>
    </>
  );
}

/** Background upload + tuning controls. */
export function BackgroundPicker(props: {
  appearance: AppSettings['appearance'];
  onChange: (patch: Partial<AppSettings['appearance']>) => void;
}) {
  const { appearance, onChange } = props;

  const onFile = (file: File | null) => {
    if (!file) return;
    // Accept images and gifs; cap at ~8MB to keep settings.json sane.
    if (file.size > 8 * 1024 * 1024) {
      alert('Please pick an image/GIF under 8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => onChange({ backgroundData: String(reader.result) });
    reader.readAsDataURL(file);
  };

  return (
    <div className="bg-picker">
      <div className="bg-row">
        <label className="btn ghost file-btn">
          Upload image / GIF
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => {
              onFile(e.target.files?.[0] ?? null);
              e.target.value = ''; // so the same picture can be picked again
            }}
            hidden
          />
        </label>
        {appearance.backgroundData && (
          <button className="btn ghost tiny" onClick={() => onChange({ backgroundData: '' })}>
            Remove
          </button>
        )}
      </div>

      {appearance.backgroundData && (
        <>
          <div className="bg-preview">
            <img src={appearance.backgroundData} alt="background preview" />
          </div>
          <label className="slider-row">
            Opacity {Math.round(appearance.backgroundOpacity * 100)}%
            <input
              type="range"
              min={0}
              max={100}
              value={appearance.backgroundOpacity * 100}
              onChange={(e) => onChange({ backgroundOpacity: Number(e.target.value) / 100 })}
            />
          </label>
          <label className="slider-row">
            Blur {appearance.backgroundBlur}px
            <input
              type="range"
              min={0}
              max={20}
              value={appearance.backgroundBlur}
              onChange={(e) => onChange({ backgroundBlur: Number(e.target.value) })}
            />
          </label>
        </>
      )}
    </div>
  );
}
