'use client';

import { useActionState, useRef, useState, useEffect, useTransition, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { Send, User as UserIcon, Calendar, Phone, Mail, Car, MapPin, Tag, Paperclip, FileText, Clock, IdCard, Building2, RectangleHorizontal, CheckCircle2, Pencil, X, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import type { Attachment, Claim, ClaimHistory, User } from '@prisma/client';
import { addHistoryEntry, changeClaimStatus, reassignClaim, deleteClaimAction, type ClaimFormState, type DeleteClaimState } from '@/actions/claims';
import { STATUSES, RESOLUTION_TYPES, HISTORY_TYPES, CLOSED_STATUSES, channelLabel, historyTypeLabel } from '@/lib/constants';
import { formatDate, formatDateTime, formatDateTimeLong } from '@/lib/formatDate';

type HistoryWithAttachments = ClaimHistory & { attachments: Attachment[] };
type ClaimWithRelations = Claim & { assignedTo: User; history: HistoryWithAttachments[]; attachments: Attachment[] };

/** Reescribe el FileList real del input a partir de un arreglo de File — es la única forma de controlar qué archivos trae un <input type="file"> sin recrearlo. */
function syncFileInput(input: HTMLInputElement | null, files: File[]) {
    if (!input) return;
    const dataTransfer = new DataTransfer();
    for (const file of files) dataTransfer.items.add(file);
    input.files = dataTransfer.files;
}

function getStatusStyle(s: string) {
    switch (s) {
        case 'NUEVO': return 'bg-blue-100 text-blue-700 border-blue-200';
        case 'EN_REVISION': return 'bg-amber-100 text-amber-700 border-amber-200';
        case 'ESPERANDO_CLIENTE': return 'bg-purple-100 text-purple-700 border-purple-200';
        case 'RESUELTO': return 'bg-emerald-100 text-emerald-700 border-emerald-200';
        case 'CERRADO': return 'bg-slate-100 text-slate-700 border-slate-200';
        default: return 'bg-slate-100 text-slate-700 border-slate-200';
    }
}

const initialState: ClaimFormState = {};
const initialDeleteState: DeleteClaimState = {};

export function ClaimDetail({ claim, users, canReassign, canDelete }: { claim: ClaimWithRelations; users: User[]; canReassign: boolean; canDelete: boolean }) {
    const chatEndRef = useRef<HTMLDivElement>(null);
    const noteFormRef = useRef<HTMLFormElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [noteFiles, setNoteFiles] = useState<File[]>([]);
    const [pendingStatus, setPendingStatus] = useState(claim.status);
    const [showResolutionModal, setShowResolutionModal] = useState(false);
    const [toast, setToast] = useState<string | null>(null);
    const [historyState, historyAction, historyPending] = useActionState(addHistoryEntry.bind(null, claim.id), initialState);
    const [statusState, statusAction, statusPending] = useActionState(changeClaimStatus.bind(null, claim.id), initialState);
    const [deleteState, deleteFormAction, deletePending] = useActionState(deleteClaimAction, initialDeleteState);
    const [, startReassignTransition] = useTransition();

    function handleDeleteSubmit(e: React.FormEvent<HTMLFormElement>) {
        if (!window.confirm(`¿Eliminar el reclamo ${claim.code}? Esta acción no se puede deshacer.`)) {
            e.preventDefault();
        }
    }

    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [claim.history.length]);

    useEffect(() => {
        // Se depende del objeto completo (no de `.success`) porque la acción
        // devuelve el mismo texto de éxito en cada guardado — comparar solo
        // el string hace que React no detecte cambio del segundo guardado en
        // adelante dentro de la misma sesión, y el formulario nunca se limpia.
        if (historyState.success) {
            noteFormRef.current?.reset();
            setNoteFiles([]);
        }
    }, [historyState]);

    useEffect(() => {
        if (statusState.success) {
            setShowResolutionModal(false);
            setToast(statusState.success);
            const timer = setTimeout(() => setToast(null), 3000);
            return () => clearTimeout(timer);
        }
    }, [statusState]);

    const needsResolution = CLOSED_STATUSES.includes(pendingStatus as 'RESUELTO' | 'CERRADO');

    // El input nativo reemplaza su selección completa cada vez que se vuelve a
    // abrir el explorador de archivos — se fusiona con lo ya elegido (sin
    // duplicar) para poder ir agregando adjuntos de a uno, y se reescribe el
    // input para que el envío del formulario incluya el set acumulado.
    function handleNoteFilesChange(e: ChangeEvent<HTMLInputElement>) {
        const picked = Array.from(e.target.files ?? []);
        setNoteFiles((prev) => {
            const merged = [...prev];
            for (const file of picked) {
                if (!merged.some((f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)) {
                    merged.push(file);
                }
            }
            syncFileInput(fileInputRef.current, merged);
            return merged;
        });
    }

    function removeNoteFile(index: number) {
        setNoteFiles((prev) => {
            const next = prev.filter((_, i) => i !== index);
            syncFileInput(fileInputRef.current, next);
            return next;
        });
    }

    function handleStatusChange(e: ChangeEvent<HTMLSelectElement>) {
        const next = e.target.value;
        setPendingStatus(next);
        setShowResolutionModal(CLOSED_STATUSES.includes(next as 'RESUELTO' | 'CERRADO'));
    }

    function closeResolutionModal() {
        setShowResolutionModal(false);
        // Si el cierre se cancela y el reclamo todavía no estaba resuelto/cerrado
        // de antes, se vuelve al estado real para no dejar el selector mostrando
        // un cambio que nunca se guardó.
        if (!CLOSED_STATUSES.includes(claim.status as 'RESUELTO' | 'CERRADO')) {
            setPendingStatus(claim.status);
        }
    }

    // Documentos del Caso (punto 7): se juntan los de la creación y los de
    // cada entrada de la bitácora en una sola lista ordenada por fecha, cada
    // uno con quién lo subió y en qué contexto.
    const allDocuments = [
        ...claim.attachments.map((a) => ({ ...a, context: 'Reclamo' })),
        ...claim.history.flatMap((h) => h.attachments.map((a) => ({ ...a, context: historyTypeLabel(h.type) }))),
    ].sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

    return (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <div className="flex items-center flex-wrap gap-3">
                        <h2 className="text-2xl font-extrabold text-slate-800">Ticket {claim.code}</h2>
                        <span className={clsx('px-3 py-1 rounded-full text-xs font-bold border shadow-sm', getStatusStyle(claim.status))}>
                            {STATUSES.find((s) => s.value === claim.status)?.label}
                        </span>
                        <span className="px-3 py-1 rounded-full text-xs font-bold border bg-slate-50 text-slate-500 border-slate-200">
                            Canal: {channelLabel(claim.channel)}
                        </span>
                    </div>
                    <p className="text-sm text-slate-500 mt-1 flex items-center">
                        <Calendar size={14} className="mr-1.5" /> Ingresado el{' '}
                        {/* El espacio antes de "a.m./p.m." puede venir como un carácter Unicode distinto
                            entre el Intl del server (Node) y el del navegador — mismo texto visible,
                            inofensivo, pero dispara un falso positivo de hidratación sin esto. */}
                        <span suppressHydrationWarning>{formatDateTime(claim.createdAt)}</span>
                    </p>
                </div>

                <div className="flex items-start gap-3">
                    <form id="claim-status-form" action={statusAction} className="flex flex-col items-end gap-2 bg-white p-3 rounded-xl shadow-sm border border-slate-200">
                        <div className="flex flex-wrap items-center justify-end gap-3">
                            <label className="text-sm font-bold text-slate-700">Estado:</label>
                            <select
                                name="status"
                                value={pendingStatus}
                                onChange={handleStatusChange}
                                className="bg-slate-50 border-slate-200 rounded-lg text-sm font-semibold p-2 focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer"
                            >
                                {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                            </select>
                            {needsResolution ? (
                                <button
                                    type="button"
                                    onClick={() => setShowResolutionModal(true)}
                                    className="flex items-center px-3 py-2 bg-emerald-50 text-emerald-700 border border-emerald-200 text-sm font-bold rounded-lg hover:bg-emerald-100 transition-colors"
                                >
                                    <Pencil size={14} className="mr-1.5" />
                                    {claim.resolutionNotes ? 'Editar Solución' : 'Completar Solución'}
                                </button>
                            ) : (
                                <button type="submit" disabled={statusPending} className="px-3 py-2 bg-indigo-600 text-white text-sm font-bold rounded-lg hover:bg-indigo-700 disabled:opacity-60 transition-colors">
                                    Guardar
                                </button>
                            )}
                        </div>
                        {statusState.error && !showResolutionModal && <p className="text-xs text-red-600 font-medium">{statusState.error}</p>}
                    </form>

                    {canDelete && (
                        <form action={deleteFormAction} onSubmit={handleDeleteSubmit} className="shrink-0">
                            <input type="hidden" name="claimId" value={claim.id} />
                            <button
                                type="submit"
                                disabled={deletePending}
                                title="Eliminar reclamo"
                                className="flex items-center justify-center w-11 h-11 bg-white border border-red-200 text-red-500 rounded-xl hover:bg-red-50 transition-colors shadow-sm disabled:opacity-50"
                            >
                                <Trash2 size={18} />
                            </button>
                            {deleteState.error && <p className="text-xs text-red-600 font-medium mt-1.5 max-w-[150px] text-right">{deleteState.error}</p>}
                        </form>
                    )}
                </div>
            </div>

            {showResolutionModal && createPortal(
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4" onClick={closeResolutionModal}>
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md relative" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between p-5 border-b border-slate-100">
                            <h3 className="text-lg font-bold text-slate-800 flex items-center">
                                <CheckCircle2 size={20} className="mr-2 text-emerald-500" /> Finalizar Reclamo
                            </h3>
                            <button type="button" onClick={closeResolutionModal} className="text-slate-400 hover:text-slate-600">
                                <X size={22} />
                            </button>
                        </div>
                        <div className="p-5 space-y-4">
                            <p className="text-sm text-slate-500">Registra cómo se resolvió este caso antes de guardar el cambio de estado.</p>
                            <div>
                                <label className="block text-sm font-bold text-slate-700 mb-1.5">Clasificación de la Respuesta *</label>
                                <select
                                    name="resolutionType"
                                    form="claim-status-form"
                                    defaultValue={claim.resolutionType ?? ''}
                                    required
                                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none"
                                >
                                    <option value="" disabled>Selecciona...</option>
                                    {RESOLUTION_TYPES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-sm font-bold text-slate-700 mb-1.5">Solución Definitiva *</label>
                                <textarea
                                    name="resolutionNotes"
                                    form="claim-status-form"
                                    defaultValue={claim.resolutionNotes ?? ''}
                                    required={!claim.resolutionNotes}
                                    placeholder="Describe la solución definitiva aplicada a este caso..."
                                    rows={4}
                                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none resize-none"
                                />
                            </div>
                            {statusState.error && <p className="text-xs text-red-600 font-medium">{statusState.error}</p>}
                        </div>
                        <div className="flex justify-end gap-2 p-5 border-t border-slate-100">
                            <button type="button" onClick={closeResolutionModal} className="px-4 py-2 text-slate-600 font-medium text-sm hover:bg-slate-100 rounded-lg transition-colors">
                                Cancelar
                            </button>
                            <button type="submit" form="claim-status-form" disabled={statusPending} className="px-5 py-2 bg-indigo-600 text-white font-bold text-sm rounded-lg hover:bg-indigo-700 disabled:opacity-60 transition-colors">
                                {statusPending ? 'Guardando...' : 'Guardar'}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}

            {toast && createPortal(
                <div className="fixed top-5 right-5 z-[60] flex items-center bg-emerald-600 text-white px-4 py-3 rounded-xl shadow-xl">
                    <CheckCircle2 size={18} className="mr-2 shrink-0" />
                    <span className="text-sm font-bold">{toast}</span>
                </div>,
                document.body,
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="space-y-6">
                    <div className="glass-card overflow-hidden">
                        <div className="bg-gradient-to-r from-slate-800 to-slate-900 p-4">
                            <h3 className="text-lg font-bold text-white flex items-center">
                                <UserIcon size={18} className="mr-2 text-indigo-400" /> Información del Cliente
                            </h3>
                        </div>
                        <div className="p-5 space-y-4 bg-white">
                            <div>
                                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Nombre Completo</p>
                                <p className="font-bold text-slate-800 text-lg">{claim.customerName}</p>
                            </div>
                            <div className="flex items-center bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                                <IdCard size={16} className="text-slate-400 mr-3" />
                                <span className="text-sm text-slate-700 font-medium">{claim.rut}</span>
                            </div>
                            <div className="flex items-center bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                                <Mail size={16} className="text-slate-400 mr-3" />
                                <span className="text-sm text-slate-700 font-medium">{claim.email}</span>
                            </div>
                            <div className="flex items-center bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                                <Phone size={16} className="text-slate-400 mr-3" />
                                <span className="text-sm text-slate-700 font-medium">{claim.phone}</span>
                            </div>
                        </div>
                    </div>

                    <div className="glass-card overflow-hidden">
                        <div className="bg-slate-50 p-4 border-b border-slate-100">
                            <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wider flex items-center">
                                <Tag size={16} className="mr-2 text-indigo-500" /> Detalles del Caso
                            </h3>
                        </div>
                        <div className="p-5 space-y-4 bg-white">
                            <div className="flex items-start">
                                <Car size={16} className="text-slate-400 mr-3 mt-0.5" />
                                <div>
                                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Vehículo</p>
                                    {claim.brand ? (
                                        <p className="font-bold text-slate-800">{claim.brand} {claim.vehicleModel}</p>
                                    ) : (
                                        <p className="font-bold text-slate-500">No aplica (sin vehículo)</p>
                                    )}
                                </div>
                            </div>
                            {claim.brand && (
                                <div className="flex items-start">
                                    <RectangleHorizontal size={16} className="text-slate-400 mr-3 mt-0.5" />
                                    <div>
                                        <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Patente</p>
                                        {claim.plate ? (
                                            <p className="font-bold text-slate-800 font-mono tracking-wider uppercase">{claim.plate}</p>
                                        ) : (
                                            <p className="font-bold text-slate-500">No informada</p>
                                        )}
                                    </div>
                                </div>
                            )}
                            <div className="flex items-start">
                                <MapPin size={16} className="text-slate-400 mr-3 mt-0.5" />
                                <div>
                                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Área Derivada</p>
                                    <p className="font-bold text-slate-800">{claim.area}</p>
                                </div>
                            </div>
                            <div className="flex items-start">
                                <Building2 size={16} className="text-slate-400 mr-3 mt-0.5" />
                                <div>
                                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Sucursal</p>
                                    <p className="font-bold text-slate-800">{claim.branch}</p>
                                </div>
                            </div>
                            <div className="flex items-start">
                                <Calendar size={16} className="text-slate-400 mr-3 mt-0.5" />
                                <div>
                                    <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Fecha Compra/Visita</p>
                                    <p className="font-bold text-slate-800">{formatDate(claim.eventDate)}</p>
                                </div>
                            </div>
                            <div className="pt-4 border-t border-slate-100 mt-4">
                                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Solución Esperada</p>
                                <p className="text-sm text-slate-700">{claim.expectedSolution}</p>
                            </div>

                            <div className="pt-4 border-t border-slate-100 mt-4">
                                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Responsable Actual</p>
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center">
                                        <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-[10px] font-bold mr-2">
                                            {claim.assignedTo.name.charAt(0)}
                                        </div>
                                        <p className="font-bold text-slate-700">{claim.assignedTo.name}</p>
                                    </div>
                                </div>
                                {canReassign && (
                                    <form
                                        action={(formData) => startReassignTransition(() => reassignClaim(claim.id, formData))}
                                        className="flex items-center gap-2 mt-2"
                                    >
                                        <select name="assignedToId" defaultValue={claim.assignedToId} className="flex-1 p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none">
                                            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                                        </select>
                                        <button type="submit" className="px-2.5 py-2 bg-slate-800 text-white text-xs font-bold rounded-lg hover:bg-slate-700 transition-colors shrink-0">
                                            Reasignar
                                        </button>
                                    </form>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="glass-card overflow-hidden">
                        <div className="bg-slate-50 p-4 border-b border-slate-100">
                            <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wider flex items-center">
                                <FileText size={16} className="mr-2 text-indigo-500" /> Documentos del Caso {allDocuments.length > 0 && `(${allDocuments.length})`}
                            </h3>
                        </div>
                        <div className="p-5 bg-white">
                            {allDocuments.length > 0 ? (
                                <div className="space-y-2">
                                    {allDocuments.map((file) => (
                                        <a key={file.id} href={file.path} target="_blank" rel="noreferrer" className="flex items-center p-2 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors group">
                                            <div className="w-8 h-8 rounded bg-indigo-50 flex items-center justify-center mr-3 group-hover:bg-indigo-100 shrink-0">
                                                <FileText size={16} className="text-indigo-600" />
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <p className="text-sm font-bold text-slate-700 truncate">{file.filename}</p>
                                                <p className="text-xs text-slate-500">
                                                    {(file.size / 1024).toFixed(1)} KB · Subido por <span className="font-semibold">{file.uploadedByName}</span> · {file.context} · {formatDate(file.uploadedAt)}
                                                </p>
                                            </div>
                                        </a>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-sm text-slate-400">Sin documentos adjuntos todavía.</p>
                            )}
                        </div>
                    </div>
                </div>

                <div className="lg:col-span-2 space-y-6">
                    <div className="glass-card overflow-hidden">
                        <div className="p-6 bg-white">
                            <h3 className="text-sm font-bold text-slate-400 uppercase tracking-wider mb-3">Motivo Original del Reclamo</h3>
                            <div className="bg-slate-50/50 p-5 rounded-xl border border-slate-200 relative">
                                <div className="absolute top-0 left-0 w-1 h-full bg-indigo-500 rounded-l-xl"></div>
                                <p className="text-slate-700 leading-relaxed font-medium italic text-[15px]">&ldquo;{claim.description}&rdquo;</p>
                            </div>
                        </div>
                        {claim.resolutionNotes && (
                            <div className="p-6 pt-0 bg-white">
                                <h3 className="text-sm font-bold text-slate-400 uppercase tracking-wider mb-3 flex items-center">
                                    <CheckCircle2 size={14} className="mr-1.5 text-emerald-500" /> Solución Definitiva
                                </h3>
                                <div className="bg-emerald-50/50 p-5 rounded-xl border border-emerald-200 relative">
                                    <div className="absolute top-0 left-0 w-1 h-full bg-emerald-500 rounded-l-xl"></div>
                                    <p className="text-slate-700 leading-relaxed font-medium text-[15px] whitespace-pre-wrap">{claim.resolutionNotes}</p>
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="glass-card flex flex-col h-[650px] overflow-hidden">
                        <div className="flex-1 overflow-y-auto bg-slate-50/50 p-6 space-y-6">
                            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider text-center relative">
                                <span className="bg-slate-50/50 px-3 relative z-10">Bitácora de Gestión</span>
                                <div className="absolute top-1/2 left-0 w-full h-px bg-slate-200 -z-0"></div>
                            </h4>

                            <div className="space-y-0 pl-2 mt-4 pb-10">
                                {claim.history.map((h, i) => {
                                    const isSystem = h.userId === null;
                                    const isLast = i === claim.history.length - 1;

                                    return (
                                        <div key={h.id} className="relative pl-8 pb-6 group">
                                            {!isLast && <div className="absolute left-[11px] top-6 bottom-[-24px] w-0.5 bg-slate-200"></div>}
                                            <div className={clsx('absolute left-0 top-1 w-6 h-6 rounded-full border-4 border-slate-50 flex items-center justify-center shadow-sm z-10', isSystem ? 'bg-slate-400' : 'bg-indigo-500')}></div>

                                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm hover:shadow-md transition-shadow p-5">
                                                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start mb-3 border-b border-slate-100 pb-3 gap-2">
                                                    <div>
                                                        <span className="font-extrabold text-slate-800 text-base">{h.authorName}</span>
                                                        <span className="ml-3 inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200 uppercase tracking-wider">
                                                            {historyTypeLabel(h.type)}
                                                        </span>
                                                    </div>
                                                    <span className="text-xs font-semibold text-slate-500 flex items-center bg-slate-50 px-2 py-1 rounded-md border border-slate-100">
                                                        <Clock size={14} className="mr-1.5 text-slate-400" />
                                                        <span suppressHydrationWarning>{formatDateTimeLong(h.createdAt)}</span>
                                                    </span>
                                                </div>

                                                <p className="text-slate-700 text-[15px] whitespace-pre-wrap leading-relaxed font-medium">{h.text}</p>

                                                {h.attachments.length > 0 && (
                                                    <div className="mt-4 pt-4 space-y-2 border-t border-slate-100">
                                                        <div className="flex flex-wrap gap-3">
                                                            {h.attachments.map((att) => (
                                                                <a key={att.id} href={att.path} target="_blank" rel="noreferrer" className="flex items-center p-2.5 rounded-lg text-sm bg-indigo-50/50 border border-indigo-100 hover:bg-indigo-50 transition-colors w-fit">
                                                                    <FileText size={18} className="text-indigo-600 mr-2.5" />
                                                                    <div>
                                                                        <p className="truncate font-bold text-slate-700 max-w-[200px] leading-tight">{att.filename}</p>
                                                                        <p className="text-[10px] text-slate-500 mt-0.5">{(att.size / 1024).toFixed(1)} KB</p>
                                                                    </div>
                                                                </a>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                                <div ref={chatEndRef} />
                            </div>
                        </div>

                        <form ref={noteFormRef} action={historyAction} className="p-4 bg-white border-t border-slate-100 space-y-2">
                            {noteFiles.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                    {noteFiles.map((file, i) => (
                                        <span key={`${file.name}-${file.size}-${file.lastModified}`} className="flex items-center gap-1.5 bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-semibold pl-2.5 pr-1.5 py-1 rounded-lg">
                                            <Paperclip size={12} className="shrink-0" />
                                            <span className="max-w-[220px] truncate">{file.name}</span>
                                            <button
                                                type="button"
                                                onClick={() => removeNoteFile(i)}
                                                title="Quitar archivo"
                                                className="p-0.5 rounded-full text-indigo-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                                            >
                                                <X size={13} />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            )}
                            <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 bg-slate-50 p-2 rounded-2xl border border-slate-200 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-500/20 transition-all">
                                <div className="flex items-start gap-2 sm:gap-3">
                                    <div className="flex flex-col gap-1 shrink-0">
                                        <span className="hidden sm:block h-[14px]" aria-hidden="true" />
                                        <button
                                            type="button"
                                            onClick={() => fileInputRef.current?.click()}
                                            title="Adjuntar archivo"
                                            className={clsx(
                                                'relative p-3 rounded-xl border transition-colors shrink-0 shadow-sm',
                                                noteFiles.length > 0
                                                    ? 'text-indigo-600 bg-white border-indigo-200'
                                                    : 'text-slate-400 bg-white border-slate-200 hover:text-indigo-600',
                                            )}
                                        >
                                            <Paperclip size={20} />
                                            {noteFiles.length > 0 && (
                                                <span className="absolute -top-1.5 -right-1.5 bg-indigo-600 text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center">
                                                    {noteFiles.length}
                                                </span>
                                            )}
                                        </button>
                                    </div>
                                    <input
                                        type="file" name="attachments" ref={fileInputRef} className="hidden" multiple
                                        onChange={handleNoteFilesChange}
                                    />

                                    <div className="flex flex-col gap-1 shrink-0">
                                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide leading-[14px] h-[14px] whitespace-nowrap">Tipo de Gestión</span>
                                        <select
                                            name="type"
                                            defaultValue="NOTA"
                                            className="bg-white border border-slate-200 rounded-xl shadow-sm px-3 py-3 text-sm font-semibold text-slate-600 outline-none cursor-pointer"
                                        >
                                            {HISTORY_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                                        </select>
                                    </div>
                                </div>

                                <div className="flex items-center sm:items-start gap-2 sm:gap-3 flex-1 min-w-0">
                                    <div className="flex-1 flex flex-col gap-1 min-w-0">
                                        <span className="hidden sm:block h-[14px]" aria-hidden="true" />
                                        <textarea
                                            name="text"
                                            required
                                            placeholder="Escribe una nota interna, resolución o resumen de la gestión..."
                                            className="w-full bg-transparent border-none p-2 focus:ring-0 outline-none resize-none max-h-40 min-h-[76px] text-sm text-slate-700"
                                            rows={3}
                                        ></textarea>
                                    </div>
                                    <div className="flex flex-col gap-1 shrink-0">
                                        <span className="hidden sm:block h-[14px]" aria-hidden="true" />
                                        <button type="submit" disabled={historyPending} className="flex items-center justify-center bg-indigo-600 disabled:bg-slate-300 disabled:cursor-not-allowed text-white w-11 h-11 rounded-xl hover:bg-indigo-700 transition-colors shadow-md shrink-0">
                                            <Send size={18} className="translate-x-[-1px] translate-y-[1px]" />
                                        </button>
                                    </div>
                                </div>
                            </div>
                            {historyState.error && <p className="text-xs text-red-600 font-medium text-center">{historyState.error}</p>}
                        </form>
                    </div>
                </div>
            </div>
        </div>
    );
}
