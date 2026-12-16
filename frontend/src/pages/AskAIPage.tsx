import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { FileText, Send, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { type AskAIResponse, askKnowledgeBase, fetchAIStatus } from '@/api/ai';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface QAEntry {
  question: string;
  response: AskAIResponse;
}

export function AskAIPage() {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<QAEntry[]>([]);

  const { data: status } = useQuery({
    queryKey: ['ai-status'],
    queryFn: fetchAIStatus,
  });

  const askMut = useMutation({
    mutationFn: askKnowledgeBase,
    onSuccess: (response, q) => {
      setHistory((prev) => [...prev, { question: q, response }]);
      setQuestion('');
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || askMut.isPending) return;
    askMut.mutate(q);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Ask Your Knowledge Base</h1>
          <p className="text-sm text-muted-foreground">
            Ask questions and retrieve answers grounded in your personal notes.
          </p>
        </div>
        {status && (
          <div className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              Provider: {status.configured ? status.provider : 'Fallback Retrieval (No LLM Key)'}
            </span>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask anything about your notes (e.g., What did I write about pgvector?)"
          className="flex-1"
        />
        <Button type="submit" disabled={askMut.isPending || !question.trim()}>
          <Send className="h-4 w-4" />
          {askMut.isPending ? 'Thinking...' : 'Ask'}
        </Button>
      </form>

      <div className="space-y-4">
        {history.length === 0 && (
          <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
            Ask a question above to query your notes with citations.
          </div>
        )}

        {history.map((item, idx) => (
          <div key={idx} className="rounded-xl border bg-card p-5 space-y-4">
            <div className="text-sm font-semibold">{item.question}</div>
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
              {item.response.answer}
            </div>
            {item.response.citations.length > 0 && (
              <div className="border-t pt-3 space-y-2">
                <div className="text-xs font-medium text-muted-foreground">Cited Sources</div>
                <div className="flex flex-wrap gap-2">
                  {item.response.citations.map((c) => (
                    <Link
                      key={c.id}
                      to={`/notes/${c.id}`}
                      className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-2.5 py-1 text-xs hover:bg-accent"
                    >
                      <FileText className="h-3 w-3" />
                      <span>{c.title}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
