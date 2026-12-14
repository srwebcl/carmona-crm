import { Suspense } from 'react';
import { requireUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasFullAccess } from '@/lib/routing';
import { MANAGEMENT_HISTORY_WHERE } from '@/lib/constants';
import { buildClaimsWhere, parseClaimsFilters, type RawSearchParams } from '@/lib/claimsFilter';
import { ClaimsSearchBar } from '@/components/ClaimsSearchBar';
import { ClaimsTable } from '@/components/ClaimsTable';

export default async function ReclamosPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
    const currentUser = await requireUser();
    const filters = parseClaimsFilters(await searchParams);
    const where = buildClaimsWhere(currentUser, filters);
    const showResponsable = hasFullAccess(currentUser);

    const [claims, responsables] = await Promise.all([
        prisma.claim.findMany({
            where,
            include: { assignedTo: true, history: { where: MANAGEMENT_HISTORY_WHERE, orderBy: { createdAt: 'desc' }, take: 1 } },
            orderBy: { createdAt: 'desc' },
        }),
        showResponsable ? prisma.user.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }) : Promise.resolve([]),
    ]);

    const rows = claims.map((c) => ({ ...c, lastActionAt: c.history[0]?.createdAt ?? c.createdAt }));

    return (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl font-extrabold text-slate-800">
                        {showResponsable ? 'Todos los Tickets' : 'Mis Tickets'}
                    </h2>
                    <p className="text-slate-500 text-sm mt-1">Gestiona y da seguimiento a los casos de clientes.</p>
                </div>
                <Suspense fallback={null}>
                    <ClaimsSearchBar responsables={responsables} showResponsable={showResponsable} />
                </Suspense>
            </div>

            <ClaimsTable claims={rows} />
        </div>
    );
}
