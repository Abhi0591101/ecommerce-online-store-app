import { useState } from 'react';

export default function usePanelLook() {
  const [panelTheme, setPanelTheme] = useState(() => {
    try {
      return localStorage.getItem('japto_admin_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const panelLookStyle = (() => {
    let accent = '#6d4aff';
    let font = 'medium';
    let btnBorder = '1';
    let btnRadius = '8';
    let btnWidth = 'auto';
    let btnSize = '13';
    let btnFamily = 'default';
    let btnStyle = 'normal';
    try {
      accent = localStorage.getItem('japto_admin_accent') || accent;
      const savedFont = localStorage.getItem('japto_admin_font');
      if (savedFont === 'small' || savedFont === 'large') font = savedFont;
      btnBorder = localStorage.getItem('japto_admin_btn_border') || btnBorder;
      btnRadius = localStorage.getItem('japto_admin_btn_radius') || btnRadius;
      btnWidth = localStorage.getItem('japto_admin_btn_width') || btnWidth;
      btnSize = localStorage.getItem('japto_admin_btn_size') || btnSize;
      btnFamily = localStorage.getItem('japto_admin_btn_family') || btnFamily;
      btnStyle = localStorage.getItem('japto_admin_btn_style') || btnStyle;
    } catch {
      /* ignore */
    }
    const families = {
      default: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
      arial: 'Arial, sans-serif',
      georgia: 'Georgia, serif',
      times: '"Times New Roman", Times, serif',
      verdana: 'Verdana, sans-serif',
      trebuchet: '"Trebuchet MS", sans-serif',
      courier: '"Courier New", Courier, monospace'
    };
    return {
      '--admin-accent': accent,
      '--admin-font': font === 'small' ? '13px' : font === 'large' ? '16px' : '14px',
      '--admin-btn-border': `${btnBorder}px`,
      '--admin-btn-radius': `${btnRadius}px`,
      '--admin-btn-width': btnWidth,
      '--admin-btn-font-size': `${btnSize}px`,
      '--admin-btn-font-family': families[btnFamily] || families.default,
      '--admin-btn-font-style': btnStyle === 'italic' ? 'italic' : 'normal',
      '--admin-btn-font-weight': btnStyle === 'bold' ? '700' : '600'
    };
  })();

  const togglePanelTheme = () => {
    setPanelTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('japto_admin_theme', next);
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  return { panelTheme, panelLookStyle, togglePanelTheme };
}
