'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth';
import { canAccessClaim, hasFullAccess, isAdminUser } from '@/lib/routing';
import { collectFiles, saveUploadedFiles } from '@/lib/uploads';
import { createClaim, attachFiles } from '@/lib/claimCreation';
import { claimFieldsSchema, manualClaimSchema, historyEntrySchema, statusChangeSchema } from '@/lib/validation';
import { sendMail, resolutionEmail } from '@/lib/mailer';
import { resolutionLabel, CLOSED_STATUSES, SYSTEM_HISTORY_TYPES } from '@/lib/constants';

export interface ClaimFormState {
    error?: string;
    success?: string;
}

const NO_ACCESS_ERROR = 'No tienes acceso a este reclamo.';

/**
 * Ingreso público de un reclamo (sin sesión) — es la página que Carmona
 * puede enlazar/embeber desde su sitio web (requisito 2).
 */
export async function createClaimFromPublicForm(_prevState: ClaimFormState, formData: FormData): Promise<ClaimFormState> {
    const parsed = claimFieldsSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) {
        return { error: parsed.error.issues[0]?.message ?? 'Revisa los datos ingresados.' };
    }

    const createdByName = 'Cliente (formulario web)';
    const claim = await createClaim({ ...parsed.data, channel: 'WEB', createdByName });

    const files = collectFiles(formData, 'attachments');
    await attachFiles(files, claim.id, createdByName);

    redirect(`/reclamo/confirmacion?code=${claim.code}`);
}

/** Ingreso manual por un administrador/jefatura, para reclamos recibidos por otro canal (requisito 3). */
export async function createClaimManual(_prevState: ClaimFormState, formData: FormData): Promise<ClaimFormState> {
    const currentUser = await requireUser();

    const parsed = manualClaimSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) {
        return { error: parsed.error.issues[0]?.message ?? 'Revisa los datos ingresados.' };
    }

    const { channel, ...fields } = parsed.data;
    const claim = await createClaim({ ...fields, channel, createdByName: currentUser.name });

    const files = collectFiles(formData, 'attachments');
    await attachFiles(files, claim.id, currentUser.name);

    revalidatePath('/reclamos');
    redirect(`/reclamos/${claim.id}`);
}

/** Trae el reclamo y chequea que el usuario pueda gestionarlo (ver canAccessClaim) antes de dejarlo. */
async function requireClaimAccess(claimId: number, currentUser: Awaited<ReturnType<typeof requireUser>>) {
    const claim = await prisma.claim.findUniqueOrThrow({ where: { id: claimId } });
    if (!canAccessClaim(currentUser, claim)) return null;
    return claim;
}

/** Registra una gestión (nota, llamada, reunión, email) en la bitácora del reclamo (requisito 6). */
export async function addHistoryEntry(claimId: number, _prevState: ClaimFormState, formData: FormData): Promise<ClaimFormState> {
    const currentUser = await requireUser();
    const claim = await requireClaimAccess(claimId, currentUser);
    if (!claim) return { error: NO_ACCESS_ERROR };

    const parsed = historyEntrySchema.safeParse({ type: formData.get('type'), text: formData.get('text') });
    if (!parsed.success) {
        return { error: parsed.error.issues[0]?.message ?? 'Revisa los datos ingresados.' };
    }

    const history = await prisma.claimHistory.create({
        data: {
            claimId,
            userId: currentUser.id,
            authorName: currentUser.name,
            type: parsed.data.type,
            text: parsed.data.text,
        },
    });

    const files = collectFiles(formData, 'attachments');
    if (files.length > 0) {
        const saved = await saveUploadedFiles(files, claimId);
        await prisma.attachment.createMany({
            data: saved.map((f) => ({ claimId, historyId: history.id, filename: f.filename, path: f.path, size: f.size, mimeType: f.mimeType, uploadedByName: currentUser.name })),
        });
    }

    revalidatePath(`/reclamos/${claimId}`);
    return { success: 'Gestión registrada.' };
}

/** Cambia el estado del reclamo; exige clasificación + solución definitiva al resolver/cerrar (requisitos 8 y 10). */
export async function changeClaimStatus(claimId: number, _prevState: ClaimFormState, formData: FormData): Promise<ClaimFormState> {
    const currentUser = await requireUser();
    const claim = await requireClaimAccess(claimId, currentUser);
    if (!claim) return { error: NO_ACCESS_ERROR };

    const parsed = statusChangeSchema.safeParse({
        status: formData.get('status'),
        resolutionType: formData.get('resolutionType') || undefined,
        resolutionNotes: formData.get('resolutionNotes') || undefined,
    });
    if (!parsed.success) {
        return { error: parsed.error.issues[0]?.message ?? 'Estado inválido.' };
    }

    const { status, resolutionType, resolutionNotes } = parsed.data;
    const isClosing = CLOSED_STATUSES.includes(status as 'RESUELTO' | 'CERRADO');
    if (isClosing && !resolutionType) {
        return { error: 'Selecciona la clasificación de la respuesta final antes de marcar el reclamo como resuelto/cerrado.' };
    }
    // La solución definitiva se exige la primera vez que se resuelve/cierra;
    // si ya quedó registrada antes, no hace falta volver a pedirla.
    if (isClosing && !resolutionNotes && !claim.resolutionNotes) {
        return { error: 'Describe la solución definitiva del caso antes de marcar el reclamo como resuelto/cerrado.' };
    }

    // closedAt = primera vez que el reclamo pasó a Resuelto o Cerrado (base
    // del "tiempo promedio de gestión" del Dashboard). Pasar de Resuelto a
    // Cerrado conserva la fecha original; si se reabre, se limpia.
    const wasClosed = CLOSED_STATUSES.includes(claim.status as 'RESUELTO' | 'CERRADO');
    const closedAt = isClosing ? (wasClosed && claim.closedAt ? claim.closedAt : new Date()) : null;

    await prisma.claim.update({
        where: { id: claimId },
        data: {
            status,
            resolutionType: resolutionType ?? claim.resolutionType,
            resolutionNotes: resolutionNotes ?? claim.resolutionNotes,
            closedAt,
        },
    });

    await prisma.claimHistory.create({
        data: {
            claimId,
            userId: currentUser.id,
            authorName: currentUser.name,
            type: SYSTEM_HISTORY_TYPES.CAMBIO_ESTADO,
            text: `Estado cambiado de "${claim.status}" a "${status}"`
                + (resolutionType ? ` — Clasificación: ${resolutionLabel(resolutionType)}` : '')
                + (resolutionNotes ? `\nSolución definitiva: ${resolutionNotes}` : ''),
        },
    });

    if (status === 'RESUELTO' && resolutionType) {
        // El envío de correo no debe hacer fallar el cambio de estado (que
        // ya quedó guardado arriba) si el SMTP está mal configurado o no
        // responde — solo se deja registro del error.
        try {
            const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
            const email = resolutionEmail({
                code: claim.code,
                customerName: claim.customerName,
                resolutionLabel: resolutionLabel(resolutionType) ?? resolutionType,
                resolutionNotes: resolutionNotes ?? claim.resolutionNotes ?? '',
                logoUrl: `${appUrl}/logo-carmona-email.png`,
            });
            await sendMail({ to: claim.email, subject: email.subject, html: email.html });
        } catch (err) {
            console.error(`[changeClaimStatus] no se pudo enviar el correo de resolución para ${claim.code}:`, err);
        }
    }

    revalidatePath(`/reclamos/${claimId}`);
    revalidatePath('/reclamos');
    return { success: 'Estado actualizado.' };
}

/** Reasignación manual del reclamo a otra jefatura/responsable (requisito 5). Solo el admin/desarrollador puede reasignar. */
export async function reassignClaim(claimId: number, formData: FormData) {
    const currentUser = await requireUser();
    if (!hasFullAccess(currentUser)) return;
    const claim = await requireClaimAccess(claimId, currentUser);
    if (!claim) return;

    const newAssigneeId = Number(formData.get('assignedToId'));
    if (!newAssigneeId) return;

    const newAssignee = await prisma.user.findUniqueOrThrow({ where: { id: newAssigneeId } });

    if (claim.assignedToId !== newAssignee.id) {
        await prisma.claim.update({ where: { id: claimId }, data: { assignedToId: newAssignee.id } });
        await prisma.claimHistory.create({
            data: {
                claimId,
                userId: currentUser.id,
                authorName: currentUser.name,
                type: SYSTEM_HISTORY_TYPES.ASIGNACION,
                text: `Reasignado manualmente a: ${newAssignee.name}.`,
            },
        });
    }

    revalidatePath(`/reclamos/${claimId}`);
}

export interface DeleteClaimState {
    error?: string;
}

/** Elimina un reclamo completo (bitácora, adjuntos y alertas en cascada). Solo el admin del negocio puede hacerlo — no el desarrollador ni ningún perfil secundario. */
export async function deleteClaimAction(_prevState: DeleteClaimState, formData: FormData): Promise<DeleteClaimState> {
    const currentUser = await requireUser();
    if (!isAdminUser(currentUser)) return { error: 'No tienes permiso para eliminar reclamos.' };

    const claimId = Number(formData.get('claimId'));
    if (!claimId) return { error: 'Reclamo inválido.' };

    await prisma.claim.delete({ where: { id: claimId } });

    revalidatePath('/reclamos');
    redirect('/reclamos');
}
