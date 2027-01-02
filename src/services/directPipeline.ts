import {
  GenerateStoryRequest,
  OnPartialStoryCallback,
  StoryGenerationResult,
} from '../types';
import { executeImageStoryboardPipeline } from './imageStoryboardPipeline';
import { executeVideoStoryboardPipeline } from './videoStoryboardPipeline';

export {
  clearGroundedProgressForRequest,
  getGroundedProgressForRequest,
} from './groundedProgress';

export { validateAndSanitizeBeat } from './pipeline/activeHelpers';

export async function executeDirectPipeline(
  req: GenerateStoryRequest,
  apiKey: string,
  userSignal?: AbortSignal,
  onStatusMessage?: (msg: string) => void,
  onPartialResult?: OnPartialStoryCallback
): Promise<StoryGenerationResult> {
  if (userSignal?.aborted) {
    throw new DOMException('Cancelled by user', 'AbortError');
  }

  if (req.generationMode !== 'video') {
    return executeImageStoryboardPipeline(req, apiKey, userSignal, onStatusMessage, onPartialResult);
  }
  return executeVideoStoryboardPipeline(req, apiKey, userSignal, onStatusMessage, onPartialResult);
}
