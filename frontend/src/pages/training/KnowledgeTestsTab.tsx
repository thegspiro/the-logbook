import { useState } from 'react';
import { GradingQueuePanel } from '@/components/training/knowledgeTests/builder/GradingQueuePanel';
import { QuestionLibraryPanel } from '@/components/training/knowledgeTests/builder/QuestionLibraryPanel';
import { TestsPanel } from '@/components/training/knowledgeTests/builder/TestsPanel';

const sections = [
  { id: 'tests', label: 'Tests' },
  { id: 'library', label: 'Question Banks & Topics' },
  { id: 'grading', label: 'Grading Queue' },
] as const;

export default function KnowledgeTestsTab() {
  const [section, setSection] = useState<(typeof sections)[number]['id']>('tests');

  return (
    <div className="space-y-4 py-6">
      <h2 className="text-theme-text-primary text-lg font-semibold">Knowledge Tests</h2>
      <nav className="flex flex-wrap gap-2" aria-label="Knowledge test sections">
        {sections.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            className={section === id ? 'btn-primary' : 'btn-secondary'}
            aria-pressed={section === id}
            onClick={() => setSection(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {section === 'tests' && <TestsPanel />}
      {section === 'library' && <QuestionLibraryPanel />}
      {section === 'grading' && <GradingQueuePanel />}
    </div>
  );
}
