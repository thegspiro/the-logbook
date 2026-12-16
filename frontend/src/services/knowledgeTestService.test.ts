import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from './apiClient';
import { knowledgeTestService } from './knowledgeTestService';

vi.mock('./apiClient', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), getUri: vi.fn() },
}));

describe('knowledgeTestService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('saves typed answers and returns the next revealed question', async () => {
    const attempt = { questions: [{ id: 'next-question' }], hidden_question_count: 1 };
    const answers = { numeric: 12, hotspot: [{ x: 0.5, y: 0.8 }], matching: { premise: 'response' } };
    vi.mocked(api.put).mockResolvedValue({ data: attempt });

    await expect(knowledgeTestService.saveAnswers('attempt', answers)).resolves.toBe(attempt);
    expect(api.put).toHaveBeenCalledOnce();
    expect(api.put).toHaveBeenCalledWith('/training/knowledge-tests/attempts/attempt/answers', { answers });
  });

  it('uploads the file as multipart and builds the protected range-capable media URL', async () => {
    const file = new File(['evidence'], 'evidence.mp4', { type: 'video/mp4' });
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    vi.mocked(api.getUri).mockReturnValue('/api/v1/training/knowledge-tests/attempts/attempt/evidence/file/download');

    await knowledgeTestService.uploadEvidence('attempt', 'question', file);
    expect(api.post).toHaveBeenCalledOnce();
    const [path, body, config] = vi.mocked(api.post).mock.calls[0] ?? [];
    expect(path).toBe('/training/knowledge-tests/attempts/attempt/evidence/question');
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get('file')).toBe(file);
    expect(config?.headers).toEqual({ 'Content-Type': 'multipart/form-data' });
    expect(config?.timeout).toBe(300_000);
    expect(knowledgeTestService.evidenceDownloadUrl('attempt', 'file')).toBe(
      '/api/v1/training/knowledge-tests/attempts/attempt/evidence/file/download'
    );
    expect(api.getUri).toHaveBeenCalledWith({
      url: '/training/knowledge-tests/attempts/attempt/evidence/file/download',
    });
  });

  it('returns an empty review queue and propagates a failed review write', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [] });
    await expect(knowledgeTestService.listReviewQueue()).resolves.toEqual([]);
    expect(api.get).toHaveBeenCalledWith('/training/knowledge-tests/review-queue');

    const error = new Error('Grade the pending answers first');
    const data = { finalize: true, grades: { answer: { points_awarded: 0.5, feedback: 'Check your units' } } };
    vi.mocked(api.post).mockRejectedValue(error);
    await expect(knowledgeTestService.reviewAttempt('attempt', data)).rejects.toBe(error);
    expect(api.post).toHaveBeenCalledWith('/training/knowledge-tests/attempts/attempt/review', data);
  });
});
