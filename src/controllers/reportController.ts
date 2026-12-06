import { Request, Response } from "express";
import reportService, { DateRange } from "../services/reportService";
import { addDays, todayInStore } from "../utils/storeTime";

// Sem periodo, os ultimos 30 dias contando hoje, no relogio da loja.
export const DEFAULT_DASHBOARD_DAYS = 30;

// O validator ja garantiu as duas datas validas ou nenhuma.
function getDateRange(query: Request["query"]): DateRange {
    if (typeof query.from === "string" && typeof query.to === "string") {
        return { from: query.from, to: query.to };
    }

    const to = todayInStore();
    return { from: addDays(to, -(DEFAULT_DASHBOARD_DAYS - 1)), to };
}

class ReportController {

    // Sem catch: falha inesperada vai para o errorHandler (500).
    async dashboard(req: Request, res: Response) {
        const dashboard = await reportService.dashboard(getDateRange(req.query));
        return res.json(dashboard);
    }
}

export default new ReportController();
