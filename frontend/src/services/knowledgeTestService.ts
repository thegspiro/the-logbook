/**
 * Online knowledge tests — `/training/knowledge-tests`.
 *
 * Its own module rather than another entry in the `services/api` barrel, which
 * nearly every screen imports; only the knowledge-test screens use it.
 */

import api from './apiClient';
import { asArray } from '../utils/asArray';
import type {
  KnowledgeAttempt,
  KnowledgeAttemptLeave,
  KnowledgeAttemptReview,
  KnowledgeAttemptSummary,
  KnowledgeAnswersUpdate,
  KnowledgeBank,
  KnowledgeBankDetail,
  KnowledgeBankUpdate,
  KnowledgeBankWrite,
  KnowledgeCategory,
  KnowledgeCategoryWrite,
  KnowledgeQuestionWrite,
  KnowledgeRetakeUnlock,
  KnowledgeRetakeUnlockCreate,
  KnowledgeReviewQueueItem,
  KnowledgeScenarioWrite,
  KnowledgeTest,
  KnowledgeTestCreate,
  KnowledgeTestDetail,
  KnowledgeTestStatus,
  KnowledgeTestUpdate,
  KnowledgeTestUsage,
} from '../types/knowledgeTest';

const testsPath = '/training/knowledge-tests';
const libraryPath = '/training/knowledge-test-library';
const banksPath = `${libraryPath}/banks`;
const categoriesPath = `${libraryPath}/categories`;
const attemptsPath = `${testsPath}/attempts`;
/** Browsers refuse a keepalive request over 64 KiB. */
const KEEPALIVE_MAX_BYTES = 60_000;

export const knowledgeTestService = {
  async list(status?: KnowledgeTestStatus): Promise<KnowledgeTest[]> {
    const response = await api.get<KnowledgeTest[]>('/training/knowledge-tests', {
      params: status ? { status } : undefined,
    });
    return asArray(response.data);
  },

  /** Officers receive the question bank (`KnowledgeTestDetail`); members do not. */
  async get(testId: string): Promise<KnowledgeTest | KnowledgeTestDetail> {
    const response = await api.get<KnowledgeTest | KnowledgeTestDetail>(`/training/knowledge-tests/${testId}`);
    return response.data;
  },

  async create(data: KnowledgeTestCreate): Promise<KnowledgeTestDetail> {
    const response = await api.post<KnowledgeTestDetail>('/training/knowledge-tests', data);
    return response.data;
  },

  async update(testId: string, data: KnowledgeTestUpdate): Promise<KnowledgeTestDetail> {
    const response = await api.patch<KnowledgeTestDetail>(`/training/knowledge-tests/${testId}`, data);
    return response.data;
  },

  async remove(testId: string): Promise<void> {
    await api.delete(`/training/knowledge-tests/${testId}`);
  },

  async addQuestion(testId: string, data: KnowledgeQuestionWrite): Promise<KnowledgeTestDetail> {
    const response = await api.post<KnowledgeTestDetail>(`/training/knowledge-tests/${testId}/questions`, data);
    return response.data;
  },

  async replaceQuestion(
    testId: string,
    questionId: string,
    data: KnowledgeQuestionWrite
  ): Promise<KnowledgeTestDetail> {
    const response = await api.put<KnowledgeTestDetail>(
      `/training/knowledge-tests/${testId}/questions/${questionId}`,
      data
    );
    return response.data;
  },

  async deleteQuestion(testId: string, questionId: string): Promise<KnowledgeTestDetail> {
    const response = await api.delete<KnowledgeTestDetail>(
      `/training/knowledge-tests/${testId}/questions/${questionId}`
    );
    return response.data;
  },

  async listAttempts(testId: string): Promise<KnowledgeAttemptSummary[]> {
    const response = await api.get<KnowledgeAttemptSummary[]>(`/training/knowledge-tests/${testId}/attempts`);
    return asArray(response.data);
  },

  /** Start, or resume the open one. */
  async startAttempt(testId: string): Promise<KnowledgeAttempt> {
    const response = await api.post<KnowledgeAttempt>(`/training/knowledge-tests/${testId}/attempts`);
    return response.data;
  },

  async getAttempt(attemptId: string): Promise<KnowledgeAttempt> {
    const response = await api.get<KnowledgeAttempt>(`/training/knowledge-tests/attempts/${attemptId}`);
    return response.data;
  },

  /** Replaces the saved set and returns newly revealed scenario questions. */
  async saveAnswers(attemptId: string, answers: KnowledgeAnswersUpdate['answers']): Promise<KnowledgeAttempt> {
    const response = await api.put<KnowledgeAttempt>(`/training/knowledge-tests/attempts/${attemptId}/answers`, {
      answers,
    });
    return response.data;
  },

  /** `keepalive` lets the report outlive the page when it is being closed. */
  async reportLeave(
    attemptId: string,
    data: KnowledgeAttemptLeave,
    options?: { keepalive?: boolean }
  ): Promise<KnowledgeAttempt> {
    const url = `${attemptsPath}/${attemptId}/leave`;
    const fits = new Blob([JSON.stringify(data)]).size <= KEEPALIVE_MAX_BYTES;
    const response =
      options?.keepalive && fits
        ? await api.post<KnowledgeAttempt>(url, data, { adapter: 'fetch', fetchOptions: { keepalive: true } })
        : await api.post<KnowledgeAttempt>(url, data);
    return response.data;
  },

  async reportReturn(attemptId: string, leaveId: string): Promise<KnowledgeAttempt> {
    return (await api.post<KnowledgeAttempt>(`${attemptsPath}/${attemptId}/return`, { leave_id: leaveId })).data;
  },

  async submitAttempt(attemptId: string): Promise<KnowledgeAttempt> {
    const response = await api.post<KnowledgeAttempt>(`/training/knowledge-tests/attempts/${attemptId}/submit`);
    return response.data;
  },

  async getUsage(testId: string): Promise<KnowledgeTestUsage> {
    return (await api.get<KnowledgeTestUsage>(`${testsPath}/${testId}/usage`)).data;
  },

  async addScenario(testId: string, data: KnowledgeScenarioWrite): Promise<KnowledgeTestDetail> {
    return (await api.post<KnowledgeTestDetail>(`${testsPath}/${testId}/scenarios`, data)).data;
  },

  async replaceScenario(
    testId: string,
    scenarioId: string,
    data: KnowledgeScenarioWrite
  ): Promise<KnowledgeTestDetail> {
    return (await api.put<KnowledgeTestDetail>(`${testsPath}/${testId}/scenarios/${scenarioId}`, data)).data;
  },

  async deleteScenario(testId: string, scenarioId: string): Promise<KnowledgeTestDetail> {
    return (await api.delete<KnowledgeTestDetail>(`${testsPath}/${testId}/scenarios/${scenarioId}`)).data;
  },

  async uploadEvidence(attemptId: string, questionId: string, file: File): Promise<KnowledgeAttempt> {
    const form = new FormData();
    form.append('file', file);
    return (
      await api.post<KnowledgeAttempt>(`${attemptsPath}/${attemptId}/evidence/${questionId}`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 300_000,
      })
    ).data;
  },

  async deleteEvidence(attemptId: string, evidenceId: string): Promise<KnowledgeAttempt> {
    return (await api.delete<KnowledgeAttempt>(`${attemptsPath}/${attemptId}/evidence/${evidenceId}`)).data;
  },

  evidenceDownloadUrl(attemptId: string, evidenceId: string): string {
    return api.getUri({ url: `${attemptsPath}/${attemptId}/evidence/${evidenceId}/download` });
  },

  async listReviewQueue(): Promise<KnowledgeReviewQueueItem[]> {
    return asArray((await api.get<KnowledgeReviewQueueItem[]>(`${testsPath}/review-queue`)).data);
  },

  async reviewAttempt(attemptId: string, data: KnowledgeAttemptReview): Promise<KnowledgeAttempt> {
    return (await api.post<KnowledgeAttempt>(`${attemptsPath}/${attemptId}/review`, data)).data;
  },

  async listRetakeUnlocks(testId: string): Promise<KnowledgeRetakeUnlock[]> {
    return asArray((await api.get<KnowledgeRetakeUnlock[]>(`${testsPath}/${testId}/retake-unlocks`)).data);
  },

  async createRetakeUnlock(testId: string, data: KnowledgeRetakeUnlockCreate): Promise<KnowledgeRetakeUnlock> {
    return (await api.post<KnowledgeRetakeUnlock>(`${testsPath}/${testId}/retake-unlocks`, data)).data;
  },

  async deleteRetakeUnlock(testId: string, unlockId: string): Promise<void> {
    await api.delete(`${testsPath}/${testId}/retake-unlocks/${unlockId}`);
  },

  async listCategories(): Promise<KnowledgeCategory[]> {
    return asArray((await api.get<KnowledgeCategory[]>(categoriesPath)).data);
  },

  async createCategory(data: KnowledgeCategoryWrite): Promise<KnowledgeCategory> {
    return (await api.post<KnowledgeCategory>(categoriesPath, data)).data;
  },

  async updateCategory(categoryId: string, data: KnowledgeCategoryWrite): Promise<KnowledgeCategory> {
    return (await api.put<KnowledgeCategory>(`${categoriesPath}/${categoryId}`, data)).data;
  },

  async deleteCategory(categoryId: string): Promise<void> {
    await api.delete(`${categoriesPath}/${categoryId}`);
  },

  async listBanks(): Promise<KnowledgeBank[]> {
    return asArray((await api.get<KnowledgeBank[]>(banksPath)).data);
  },

  async getBank(bankId: string): Promise<KnowledgeBankDetail> {
    return (await api.get<KnowledgeBankDetail>(`${banksPath}/${bankId}`)).data;
  },

  async createBank(data: KnowledgeBankWrite): Promise<KnowledgeBankDetail> {
    return (await api.post<KnowledgeBankDetail>(banksPath, data)).data;
  },

  async updateBank(bankId: string, data: KnowledgeBankUpdate): Promise<KnowledgeBankDetail> {
    return (await api.patch<KnowledgeBankDetail>(`${banksPath}/${bankId}`, data)).data;
  },

  async deleteBank(bankId: string): Promise<void> {
    await api.delete(`${banksPath}/${bankId}`);
  },

  async addBankQuestion(bankId: string, data: KnowledgeQuestionWrite): Promise<KnowledgeBankDetail> {
    return (await api.post<KnowledgeBankDetail>(`${banksPath}/${bankId}/questions`, data)).data;
  },

  async replaceBankQuestion(
    bankId: string,
    questionId: string,
    data: KnowledgeQuestionWrite
  ): Promise<KnowledgeBankDetail> {
    return (await api.put<KnowledgeBankDetail>(`${banksPath}/${bankId}/questions/${questionId}`, data)).data;
  },

  async deleteBankQuestion(bankId: string, questionId: string): Promise<KnowledgeBankDetail> {
    return (await api.delete<KnowledgeBankDetail>(`${banksPath}/${bankId}/questions/${questionId}`)).data;
  },

  async addBankScenario(bankId: string, data: KnowledgeScenarioWrite): Promise<KnowledgeBankDetail> {
    return (await api.post<KnowledgeBankDetail>(`${banksPath}/${bankId}/scenarios`, data)).data;
  },

  async replaceBankScenario(
    bankId: string,
    scenarioId: string,
    data: KnowledgeScenarioWrite
  ): Promise<KnowledgeBankDetail> {
    return (await api.put<KnowledgeBankDetail>(`${banksPath}/${bankId}/scenarios/${scenarioId}`, data)).data;
  },

  async deleteBankScenario(bankId: string, scenarioId: string): Promise<KnowledgeBankDetail> {
    return (await api.delete<KnowledgeBankDetail>(`${banksPath}/${bankId}/scenarios/${scenarioId}`)).data;
  },
};
