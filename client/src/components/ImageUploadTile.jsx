import { useRef } from 'react';
import './image-upload-tile.css';

export default function ImageUploadTile({
  label = 'Add Images',
  accept = 'image/*',
  multiple = false,
  disabled = false,
  onFiles
}) {
  const inputRef = useRef(null);

  return (
    <button
      type="button"
      className="image-upload-tile"
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        inputRef.current?.click();
      }}
    >
      <span className="image-upload-plus" aria-hidden>
        +
      </span>
      <span className="image-upload-label">{disabled ? 'Uploading…' : label}</span>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          if (files.length) onFiles?.(files);
        }}
      />
    </button>
  );
}
