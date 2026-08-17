import { useListNginxRules } from '@workspace/api-client-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Shield } from 'lucide-react';

export default function ServerNginx({ serverId }: { serverId: number }) {
  const { data: rules, isLoading } = useListNginxRules(serverId, { query: { enabled: !!serverId } });

  return (
    <div className="space-y-4">
      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Domain</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={3} className="text-center py-4">Loading...</TableCell></TableRow>
            ) : rules?.length === 0 ? (
              <TableRow><TableCell colSpan={3} className="text-center py-4 text-muted-foreground">No NGINX rules configured.</TableCell></TableRow>
            ) : (
              rules?.map(r => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium flex items-center gap-2">
                    <Shield className="w-4 h-4 text-muted-foreground" />
                    {r.domain}
                  </TableCell>
                  <TableCell className="text-sm font-mono text-muted-foreground">{r.target}</TableCell>
                  <TableCell>
                    <Badge variant={r.isActive ? 'default' : 'secondary'}>{r.isActive ? 'ACTIVE' : 'INACTIVE'}</Badge>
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
