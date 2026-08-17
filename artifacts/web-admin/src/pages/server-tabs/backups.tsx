import { useListBackups } from '@workspace/api-client-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Database } from 'lucide-react';

export default function ServerBackups({ serverId }: { serverId: number }) {
  const { data: backups, isLoading } = useListBackups(serverId, { query: { enabled: !!serverId } });

  return (
    <div className="space-y-4">
      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Destination</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={4} className="text-center py-4">Loading...</TableCell></TableRow>
            ) : backups?.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="text-center py-4 text-muted-foreground">No backups found.</TableCell></TableRow>
            ) : (
              backups?.map(b => (
                <TableRow key={b.id}>
                  <TableCell className="font-medium flex items-center gap-2">
                    <Database className="w-4 h-4 text-muted-foreground" />
                    {b.name}
                  </TableCell>
                  <TableCell className="text-sm">{b.type}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{b.destinationType}</TableCell>
                  <TableCell>
                    <Badge variant={b.status === 'SUCCESS' ? 'default' : b.status === 'FAILED' ? 'destructive' : 'secondary'}>
                      {b.status}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
