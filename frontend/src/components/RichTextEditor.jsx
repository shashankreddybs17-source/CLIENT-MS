import Link from '@tiptap/extension-link';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Button } from './ui.jsx';

const extensions = [
  StarterKit.configure({ heading: { levels: [2, 3] } }),
  Link.configure({ openOnClick: false, autolink: true }),
];

export function RichTextEditor({ onReady, label = 'Rich text editor' }) {
  const editor = useEditor({
    extensions,
    content: '',
    editorProps: {
      attributes: {
        'aria-label': label,
        class:
          'min-h-28 px-3 py-2 text-sm focus:outline-none [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5',
      },
    },
    onCreate: ({ editor: instance }) => onReady?.(instance),
  });
  if (!editor) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white focus-within:ring-2 focus-within:ring-primary/20">
      <div className="flex flex-wrap gap-1 border-b border-border bg-page p-1.5">
        {[
          ['Bold', () => editor.chain().focus().toggleBold().run(), editor.isActive('bold')],
          ['Italic', () => editor.chain().focus().toggleItalic().run(), editor.isActive('italic')],
          ['Bullets', () => editor.chain().focus().toggleBulletList().run(), editor.isActive('bulletList')],
          ['Numbers', () => editor.chain().focus().toggleOrderedList().run(), editor.isActive('orderedList')],
        ].map(([name, run, active]) => (
          <Button
            key={name}
            type="button"
            variant={active ? 'secondary' : 'quiet'}
            className="min-h-8 px-2 py-1 text-xs"
            aria-pressed={active}
            onClick={run}
          >
            {name}
          </Button>
        ))}
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}

export function RichText({ content, fallback }) {
  const editor = useEditor({
    extensions,
    content: content ?? fallback ?? '',
    editable: false,
    editorProps: {
      attributes: {
        class:
          'break-words [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5',
      },
    },
  });
  return editor ? <EditorContent editor={editor} /> : null;
}
