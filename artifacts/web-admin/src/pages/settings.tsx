import { useGetMe } from '@workspace/api-client-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { User, Shield, Key } from 'lucide-react';

export default function Settings() {
  const { data: me, isLoading } = useGetMe();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted-foreground mt-1">Operator profile and security.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="bg-card">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <User className="w-5 h-5 text-primary" />
              Operator Profile
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoading ? (
              <div className="text-muted-foreground">Loading...</div>
            ) : me ? (
              <>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">Display Name</label>
                  <p className="text-lg">{me.displayName || me.username}</p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">Username</label>
                  <p className="font-mono">{me.username}</p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">Email</label>
                  <p>{me.email}</p>
                </div>
                <div>
                  <label className="text-sm font-medium text-muted-foreground">Role</label>
                  <div className="mt-1">
                    <span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
                      {me.role}
                    </span>
                  </div>
                </div>
              </>
            ) : null}
          </CardContent>
        </Card>

        <Card className="bg-card">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Shield className="w-5 h-5 text-primary" />
              Security
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between p-4 border border-border rounded-lg bg-background">
              <div>
                <h3 className="font-medium">Password</h3>
                <p className="text-sm text-muted-foreground">Update your access phrase.</p>
              </div>
              <button className="text-sm font-medium text-primary hover:underline">Change</button>
            </div>
            
            <div className="flex items-center justify-between p-4 border border-border rounded-lg bg-background">
              <div>
                <h3 className="font-medium">Two-Factor Auth</h3>
                <p className="text-sm text-muted-foreground">Not configured.</p>
              </div>
              <button className="text-sm font-medium text-primary hover:underline">Enable</button>
            </div>
            
            <div className="flex items-center justify-between p-4 border border-border rounded-lg bg-background">
              <div>
                <div className="flex items-center gap-2">
                  <Key className="w-4 h-4 text-muted-foreground" />
                  <h3 className="font-medium">API Tokens</h3>
                </div>
                <p className="text-sm text-muted-foreground">Manage personal access tokens.</p>
              </div>
              <button className="text-sm font-medium text-primary hover:underline">Manage</button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
