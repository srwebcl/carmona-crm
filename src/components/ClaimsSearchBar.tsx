'use client';

import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Search, Filter, X } from 'lucide-react';
import { BRANDS, AREAS, STATUSES } from '@/lib/constants';
import { MultiSelectFilter } from '@/components/MultiSelectFilter';

const BRAND_OPTIONS = BRANDS.map((b) => ({ value: b, label: b }));
const AREA_OPTIONS = AREAS.map((a) => ({ value: a, label: a }));

const MULTI_KEYS = ['brand', 'area', 'status', 'assignedToId'] as const;
type MultiKey = (typeof MULTI_KEYS)[number];
type MultiState = Record<MultiKey, string[]>;
const EMPTY_MULTI: MultiState = { brand: [], area: [], status: [], assignedToId: [] };

interface ResponsableOption {
    id: number;
    name: string;
}

interface ClaimsSearchBarProps {
    /** Lista de responsables para el filtro — solo se usa/muestra si showResponsable es true. */
    responsables?: ResponsableOption[];
    /** Gerencia (o quien vea todo) puede filtrar por responsable; el resto ya ve su propio alcance. */
    showResponsable?: boolean;
}

/** Buscador funcional por nombre/código, marca, área, estado, responsable (selección múltiple) y rango de fecha (requisitos 9 y 10). */
export function ClaimsSearchBar({ responsables = [], showResponsable = false }: ClaimsSearchBarProps) {
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [, startTransition] = useTransition();

    const [q, setQ] = useState(searchParams.get('q') ?? '');
    // Copia local de la selección múltiple: se actualiza al instante al
    // marcar una casilla, sin esperar a que termine la navegación — si se
    // leyera directo de searchParams, marcar dos casillas seguidas podía
    // perder la primera.
    const [multi, setMulti] = useState<MultiState>(() => ({
        brand: searchParams.getAll('brand'),
        area: searchParams.getAll('area'),
        status: searchParams.getAll('status'),
        assignedToId: searchParams.getAll('assignedToId'),
    }));
    const [showFilters, setShowFilters] = useState(
        Boolean(searchParams.get('brand') || searchParams.get('area') || searchParams.get('status') || searchParams.get('assignedToId') || searchParams.get('from') || searchParams.get('to')),
    );

    function updateParam(name: string, value: string) {
        const params = new URLSearchParams(searchParams.toString());
        if (value) params.set(name, value);
        else params.delete(name);
        startTransition(() => router.push(`${pathname}?${params.toString()}`));
    }

    /** Filtros de selección múltiple: se guardan como parámetro repetido en la URL (ver parseClaimsFilters). */
    function updateMultiParam(name: MultiKey, values: string[]) {
        const next = { ...multi, [name]: values };
        setMulti(next);
        const params = new URLSearchParams(searchParams.toString());
        for (const key of MULTI_KEYS) {
            params.delete(key);
            for (const v of next[key]) params.append(key, v);
        }
        startTransition(() => router.push(`${pathname}?${params.toString()}`));
    }

    function clearFilters() {
        setQ('');
        setMulti(EMPTY_MULTI);
        startTransition(() => router.push(pathname));
    }

    const hasFilters = Boolean(
        searchParams.get('q') || searchParams.get('brand') || searchParams.get('area') || searchParams.get('status') || searchParams.get('assignedToId') || searchParams.get('from') || searchParams.get('to'),
    );

    return (
        <div className="space-y-3 w-full sm:w-auto">
            <div className="flex items-center gap-2.5">
                <form
                    className="relative group min-w-0 flex-1 sm:flex-initial"
                    onSubmit={(e) => { e.preventDefault(); updateParam('q', q); }}
                >
                    <Search className="absolute left-3.5 top-2.5 text-slate-400 group-focus-within:text-indigo-500 transition-colors" size={18} />
                    <input
                        type="text"
                        value={q}
                        onChange={(e) => setQ(e.target.value)}
                        placeholder="Buscar por cliente, N°, vehículo, área, sucursal, estado o responsable..."
                        className="w-full pl-10 pr-4 py-2.5 sm:w-56 lg:w-80 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none text-sm transition-all shadow-sm"
                    />
                </form>
                <button
                    type="button"
                    onClick={() => setShowFilters((v) => !v)}
                    title="Filtrar"
                    aria-label="Filtrar"
                    className="flex items-center justify-center w-10 h-10 bg-white border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-50 hover:border-slate-300 transition-all shadow-sm shrink-0"
                >
                    <Filter size={16} />
                </button>
                {hasFilters && (
                    <button
                        type="button"
                        onClick={clearFilters}
                        className="flex items-center px-3 py-2.5 text-slate-500 hover:text-red-600 text-sm font-medium shrink-0"
                    >
                        <X size={16} className="mr-1" /> Limpiar
                    </button>
                )}
            </div>

            {showFilters && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                    <MultiSelectFilter
                        label="Marca"
                        allLabel="Todas"
                        options={BRAND_OPTIONS}
                        selected={multi.brand}
                        onChange={(values) => updateMultiParam('brand', values)}
                    />
                    <MultiSelectFilter
                        label="Área"
                        allLabel="Todas"
                        options={AREA_OPTIONS}
                        selected={multi.area}
                        onChange={(values) => updateMultiParam('area', values)}
                    />
                    <MultiSelectFilter
                        label="Estado"
                        options={STATUSES}
                        selected={multi.status}
                        onChange={(values) => updateMultiParam('status', values)}
                    />
                    {showResponsable && (
                        <MultiSelectFilter
                            label="Responsable"
                            options={responsables.map((r) => ({ value: String(r.id), label: r.name }))}
                            selected={multi.assignedToId}
                            onChange={(values) => updateMultiParam('assignedToId', values)}
                        />
                    )}
                    <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Desde</label>
                        <input
                            type="date"
                            defaultValue={searchParams.get('from') ?? ''}
                            onChange={(e) => updateParam('from', e.target.value)}
                            className="w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-sm outline-none"
                        />
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-slate-500 mb-1">Hasta</label>
                        <input
                            type="date"
                            defaultValue={searchParams.get('to') ?? ''}
                            onChange={(e) => updateParam('to', e.target.value)}
                            className="w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-sm outline-none"
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
