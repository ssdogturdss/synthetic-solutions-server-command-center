import { useListJobs } from '@workspace/api-client-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { ListChecks } from 'lucide-react';

export default function ServerJobs({ serverId }: { serverId: number }) {
  const { data: jobs, isLoading } = useListJobs(serverId, {}, { query: { enabled: !!serverId } });

  return (
    <div className="space-y-4">
      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Type</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Progress</TableHead>
              <TableHead>Current Step</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={4} className="text-center py-4">Loading...</TableCell></TableRow>
            ) : jobs?.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="text-center py-4 text-muted-foreground">No jobs running or completed.</TableCell></TableRow>
            ) : (
              jobs?.map(job => (
                <TableRow key={job.id}>
                  <TableCell className="font-medium flex items-center gap-2">
                    <ListChecks className="w-4 h-4 text-muted-foreground" />
                    {job.type}
                  </TableCell>
                  <TableCell>
                    <Badge variant={
                      job.status === 'SUCCESS' ? 'default' : 
                      job.status === 'FAILED' ? 'destructive' : 
                      job.status === 'RUNNING' ? 'secondary' : 'outline'
                    }>
                      {job.status}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Progress value={job.progress} className="w-[60px]" />
                      <span className="text-xs text-muted-foreground">{job.progress}%</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{job.currentStep || '-'}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
