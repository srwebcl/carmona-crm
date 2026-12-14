import 'server-only';
import { prisma } from './prisma';
import { hoursBetween } from './hours';
import { sendMail, slaAlertEmail } from './mailer';
import { CLOSED_STATUSES, DEFAULT_REMINDER_REPEAT_DAYS, DEFAULT_SLA_HOURS, MANAGEMENT_HISTORY_WHERE, SYSTEM_HISTORY_TYPES } from './constants';

/** "52 horas" bajo una semana; sobre eso, en días ("9 días"), más legible en la bitácora. */
function formatElapsed(hours: number): string {
    if (hours < 24 * 7) return `${Math.floor(hours)} horas`;
    return `${Math.floor(hours / 24)} días`;
}

/**
 * Revisa todos los reclamos abiertos y avisa por correo al responsable
 * cuando no tienen gestión registrada en la bitácora:
 *
 *  - Primera alerta: al cumplirse SLA_HOURS (48 h por defecto) desde la
 *    última gestión.
 *  - Recordatorios siguientes: cada REMINDER_REPEAT_DAYS (7 días por
 *    defecto) desde la alerta anterior, mientras siga sin gestión.
 *
 * Cualquier gestión (nota, llamada, cambio de estado, reasignación, etc.)
 * reinicia el ciclo. Las propias alertas no cuentan como gestión (ver
 * MANAGEMENT_HISTORY_WHERE). Cada envío queda en el historial y en AlertLog.
 *
 * Se invoca desde el cron (ver instrumentation.ts y vercel.json) y también
 * puede llamarse manualmente para pruebas.
 */
export async function runSlaAlertCheck() {
    const thresholdHours = Number(process.env.SLA_HOURS ?? DEFAULT_SLA_HOURS);
    const repeatHours = Number(process.env.REMINDER_REPEAT_DAYS ?? DEFAULT_REMINDER_REPEAT_DAYS) * 24;
    const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
    const now = new Date();

    const claims = await prisma.claim.findMany({
        where: { status: { notIn: CLOSED_STATUSES } },
        include: {
            assignedTo: true,
            history: { where: MANAGEMENT_HISTORY_WHERE, orderBy: { createdAt: 'desc' }, take: 1 },
            alertLogs: { orderBy: { sentAt: 'desc' }, take: 1 },
        },
    });

    let alertsSent = 0;

    for (const claim of claims) {
        const lastManagementDate = claim.history[0]?.createdAt ?? claim.createdAt;
        const hoursWithoutManagement = hoursBetween(lastManagementDate, now);

        if (hoursWithoutManagement < thresholdHours) continue;

        // ¿Ya se avisó desde la última gestión? Entonces solo corresponde un
        // recordatorio una vez pasado el intervalo de repetición.
        const lastAlert = claim.alertLogs[0];
        const isReminder = lastAlert !== undefined && lastAlert.sentAt > lastManagementDate;
        if (isReminder && hoursBetween(lastAlert.sentAt, now) < repeatHours) continue;

        const email = slaAlertEmail({
            code: claim.code,
            customerName: claim.customerName,
            hoursWithoutManagement: Math.floor(hoursWithoutManagement),
            url: `${appUrl}/reclamos/${claim.id}`,
        });

        try {
            await sendMail({ to: claim.assignedTo.email, subject: email.subject, html: email.html });
        } catch (err) {
            // Un correo que falla (SMTP caído, credenciales inválidas, etc.)
            // no debe frenar la revisión del resto de los reclamos. No se
            // registra el envío ya que en realidad no llegó — se reintentará
            // en la próxima corrida del cron.
            console.error(`[sla-cron] no se pudo enviar la alerta para ${claim.code}:`, err);
            continue;
        }

        await prisma.$transaction([
            prisma.alertLog.create({
                data: { claimId: claim.id, thresholdHours: Math.floor(hoursWithoutManagement) },
            }),
            prisma.claimHistory.create({
                data: {
                    claimId: claim.id,
                    userId: null,
                    authorName: 'Sistema',
                    type: SYSTEM_HISTORY_TYPES.ALERTA_ENVIADA,
                    text: `${isReminder ? 'Recordatorio' : 'Alerta'} automática enviada a ${claim.assignedTo.name} (${claim.assignedTo.email}): ${formatElapsed(hoursWithoutManagement)} sin gestión.`,
                },
            }),
        ]);

        alertsSent++;
    }

    return { checked: claims.length, alertsSent };
}
