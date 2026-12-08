import { z } from 'zod';
import { ModelId } from './chat';

export const AdminSettings = z.object({ embeddingModel: ModelId.nullable() });
