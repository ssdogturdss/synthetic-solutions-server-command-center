import { useListAuditEvents } from '@workspace/api-client-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { ActivitySquare } from 'lucide-react';

export default function AuditLog() {
  const { data: events, isLoading } = useListAuditEvents({ limit: 100 });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Audit Log</h1>
        <p className="text-muted-foreground mt-1">Review system and operator actions.</p>
      </div>

      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Result</TableHead>
              <TableHead>Operator / IP</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={5} className="text-center py-8">Loading...</TableCell></TableRow>
            ) : events?.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">No events found.</TableCell></TableRow>
            ) : (
              events?.map(ev => (
                <TableRow key={ev.id}>
                  <TableCell className="text-sm whitespace-nowrap text-muted-foreground">
                    {new Date(ev.createdAt).toLocaleString()}
                  </TableCell>
                  <TableCell className="font-medium flex items-center gap-2">
                    <ActivitySquare className="w-4 h-4 text-muted-foreground" />
                    {ev.action}
                  </TableCell>
                  <TableCell className="text-sm">
                    {ev.targetType} {ev.targetId && <span className="text-muted-foreground">({ev.targetId})</span>}
                  </TableCell>
                  <TableCell>
                    <Badge variant={ev.result === 'SUCCESS' ? 'default' : ev.result === 'FAILED' ? 'destructive' : 'secondary'}>
                      {ev.result}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {ev.userId ? `User ${ev.userId}` : 'System'} {ev.ipAddress ? `(${ev.ipAddress})` : ''}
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
