import { FileCheck2, FileUp } from 'lucide-react';
import { useState, type InputHTMLAttributes } from 'react';
import { bytes } from '../lib/format';

/** A field for a file of this computer. The real field lies invisibly over the drawn one, so it takes clicks, keys and dropped files. */
export function FileInput({ onChange, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [file, setFile] = useState<File>(), [over, setOver] = useState(false);
  return (
    <span className="file-input" data-over={over || undefined} data-chosen={!!file || undefined}>
      <input
        {...rest} type="file"
        onChange={(e) => { setFile(e.target.files?.[0]); onChange?.(e); }}
        onDragEnter={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}
      />
      <span aria-hidden>
        {file ? <FileCheck2 size={17} /> : <FileUp size={17} />}
        {file ? <><b>{file.name}</b><small>{bytes(file.size)}</small></> : over ? 'Drop it here' : 'Choose a file, or drop it here'}
      </span>
    </span>
  );
}
