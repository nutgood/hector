import { createFileRoute } from '@tanstack/react-router';
import { BrainIcon } from 'lucide-react';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '~/components/ui/empty';

export const Route = createFileRoute('/_app/memory/')({
  component: MemoryIndex,
});

function MemoryIndex() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <BrainIcon />
        </EmptyMedia>
        <EmptyTitle>What Hector knows</EmptyTitle>
        <EmptyDescription>
          Pick a file to read or edit it. Personal files are yours alone; household files are shared with everyone here.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
