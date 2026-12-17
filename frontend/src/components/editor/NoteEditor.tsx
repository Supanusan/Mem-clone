import { useEffect, useState } from 'react';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Quote,
  Strikethrough,
} from 'lucide-react';
import { Markdown } from 'tiptap-markdown';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface NoteEditorProps {
  noteId?: string;
  initialMarkdown: string;
  onChange: (markdown: string, json: unknown) => void;
  editable?: boolean;
}

export function NoteEditor({ noteId, initialMarkdown, onChange, editable = true }: NoteEditorProps) {
  const [markdownMode, setMarkdownMode] = useState(false);
  const [rawMarkdown, setRawMarkdown] = useState(initialMarkdown);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Placeholder.configure({
        placeholder: 'Start writing, or use Markdown shortcuts (#, *, -, >)...',
      }),
      Markdown.configure({
        html: false,
        transformPastedText: true,
        transformCopiedText: true,
      }),
    ],
    content: initialMarkdown,
    editable,
    editorProps: {
      attributes: {
        class:
          'min-h-[360px] w-full focus:outline-none text-[15px] leading-relaxed [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mt-4 [&_h1]:mb-2 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mt-3 [&_h2]:mb-1.5 [&_h3]:text-lg [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-muted-foreground/40 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-muted-foreground [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_p]:my-1.5',
      },
    },
    onUpdate: ({ editor: ed }) => {
      const storage = ed.storage as unknown as { markdown?: { getMarkdown: () => string } };
      const md = storage.markdown?.getMarkdown() ?? ed.getText();
      setRawMarkdown(md);
      onChange(md, ed.getJSON());
    },
  });

  useEffect(() => {
    if (!editor) return;
    const storage = editor.storage as unknown as { markdown?: { getMarkdown: () => string } };
    const currentMd = storage.markdown?.getMarkdown() ?? '';
    if (initialMarkdown !== currentMd) {
      editor.commands.setContent(initialMarkdown);
      setRawMarkdown(initialMarkdown);
    }
  }, [noteId, initialMarkdown, editor]);

  function toggleMarkdownView() {
    if (markdownMode && editor) {
      editor.commands.setContent(rawMarkdown);
      onChange(rawMarkdown, editor.getJSON());
    }
    setMarkdownMode(!markdownMode);
  }

  if (!editor) return null;

  const toolbarButtons = [
    {
      icon: Bold,
      label: 'Bold',
      active: editor.isActive('bold'),
      onClick: () => editor.chain().focus().toggleBold().run(),
    },
    {
      icon: Italic,
      label: 'Italic',
      active: editor.isActive('italic'),
      onClick: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      icon: Strikethrough,
      label: 'Strikethrough',
      active: editor.isActive('strike'),
      onClick: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      icon: Heading1,
      label: 'Heading 1',
      active: editor.isActive('heading', { level: 1 }),
      onClick: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      icon: Heading2,
      label: 'Heading 2',
      active: editor.isActive('heading', { level: 2 }),
      onClick: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      icon: List,
      label: 'Bullet List',
      active: editor.isActive('bulletList'),
      onClick: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      icon: ListOrdered,
      label: 'Numbered List',
      active: editor.isActive('orderedList'),
      onClick: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      icon: Quote,
      label: 'Quote',
      active: editor.isActive('blockquote'),
      onClick: () => editor.chain().focus().toggleBlockquote().run(),
    },
    {
      icon: Code,
      label: 'Code Block',
      active: editor.isActive('codeBlock'),
      onClick: () => editor.chain().focus().toggleCodeBlock().run(),
    },
  ];

  return (
    <div className="space-y-3">
      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
          <div className="flex flex-wrap items-center gap-1">
            {!markdownMode &&
              toolbarButtons.map((btn) => {
                const Icon = btn.icon;
                return (
                  <Button
                    key={btn.label}
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn('h-8 w-8', btn.active && 'bg-accent text-accent-foreground')}
                    onClick={btn.onClick}
                    title={btn.label}
                  >
                    <Icon className="h-4 w-4" />
                  </Button>
                );
              })}
          </div>

          <Button type="button" variant="ghost" size="sm" onClick={toggleMarkdownView}>
            {markdownMode ? 'Rich Text' : 'Markdown'}
          </Button>
        </div>
      )}

      {markdownMode ? (
        <textarea
          value={rawMarkdown}
          onChange={(e) => {
            setRawMarkdown(e.target.value);
            onChange(e.target.value, editor.getJSON());
          }}
          className="min-h-[360px] w-full resize-y rounded-md border bg-muted/30 p-3 font-mono text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          placeholder="Write Markdown..."
        />
      ) : (
        <EditorContent editor={editor} />
      )}
    </div>
  );
}
