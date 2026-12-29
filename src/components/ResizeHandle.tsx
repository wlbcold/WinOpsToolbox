import React, { useCallback, useState } from 'react';

/**
 * Persists and drags the width of a left- or right-docked sidebar.
 * Double-click the paired ResizeHandle to restore defaultWidth.
 */
export function useResizableWidth(
  storageKey: string,
  defaultWidth: number,
  minWidth: number,
  maxWidth: number,
  side: 'left' | 'right' = 'left',
) {
  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (Number.isFinite(saved) && saved >= minWidth && saved <= maxWidth) {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return defaultWidth;
  });

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = width;
      let latestW = startW;
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: MouseEvent) => {
        const delta = side === 'left' ? ev.clientX - startX : startX - ev.clientX;
        const dynamicMax = Math.max(minWidth, Math.min(maxWidth, Math.round(window.innerWidth * 0.55)));
        latestW = Math.max(minWidth, Math.min(dynamicMax, startW + delta));
        setWidth(latestW);
      };

      const onUp = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        try {
          localStorage.setItem(storageKey, String(latestW));
        } catch {
          // ignore storage errors
        }
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [storageKey, width, minWidth, maxWidth, side],
  );

  const reset = useCallback(() => {
    setWidth(defaultWidth);
    try {
      localStorage.setItem(storageKey, String(defaultWidth));
    } catch {
      // ignore storage errors
    }
  }, [storageKey, defaultWidth]);

  return { width, onMouseDown, reset };
}

interface ResizeHandleProps {
  onMouseDown: (e: React.MouseEvent) => void;
  onDoubleClick?: () => void;
  title?: string;
  className?: string;
  showLine?: boolean;
  zClass?: string;
}

export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  onMouseDown,
  onDoubleClick,
  title = '左右拖拽调整宽度（双击恢复默认）',
  className = '',
  showLine = true,
  zClass = 'z-10',
}) => (
  <div
    onMouseDown={onMouseDown}
    onDoubleClick={onDoubleClick}
    className={`group relative w-[5px] -mx-[2px] ${zClass} shrink-0 cursor-col-resize flex items-center justify-center ${className}`}
    title={title}
  >
    <div
      className={`h-full transition-colors group-hover:w-[2px] group-hover:bg-[var(--accent)] ${
        showLine ? 'w-px' : 'w-px opacity-0 group-hover:opacity-100'
      }`}
      style={{ background: showLine ? 'var(--border)' : 'var(--accent)' }}
    />
  </div>
);
