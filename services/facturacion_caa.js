import { Op, fn, literal } from "sequelize";
import { FacturacionCAABot } from "../models/FacturacionCAABot.js";
import { getDetalleVentasGo, getPacientesGo } from "../models/go_armenia.js";
import { Paciente } from "../models/Paciente.js";
import { DetalleFacturacionCAABot } from "../models/DetalleFacturacionCAA.js";
import { sequelize } from "../db/database.js";

const ESTADOS_PRINCIPALES = ["pendiente", "procesado", "error", "excluido"];
const RESUMEN_ITEMS_VACIO = {
  total: 0,
  pendientes: 0,
  procesados: 0,
  errores: 0,
  excluidos: 0,
};

export const resumirDetalles = (detalles = []) => {
  const resumen = { ...RESUMEN_ITEMS_VACIO };
  for (const d of detalles) {
    if (d.estado_proceso === "pendiente") resumen.pendientes++;
    else if (d.estado_proceso === "procesado") resumen.procesados++;
    else if (d.estado_proceso === "error") resumen.errores++;
    else if (d.estado_proceso === "excluido") resumen.excluidos++;
  }
  resumen.total =
    resumen.pendientes +
    resumen.procesados +
    resumen.errores +
    resumen.excluidos;
  return resumen;
};

const obtenerResumenItemsPorCabeceras = async (cabeceraIds) => {
  const mapa = new Map();
  if (!cabeceraIds?.length) return mapa;

  const filas = await DetalleFacturacionCAABot.findAll({
    attributes: [
      "facturacion_caa_id",
      [fn("SUM", literal("CASE WHEN estado_proceso = 'pendiente' THEN 1 ELSE 0 END")), "pendientes"],
      [fn("SUM", literal("CASE WHEN estado_proceso = 'procesado' THEN 1 ELSE 0 END")), "procesados"],
      [fn("SUM", literal("CASE WHEN estado_proceso = 'error' THEN 1 ELSE 0 END")), "errores"],
      [fn("SUM", literal("CASE WHEN estado_proceso = 'excluido' THEN 1 ELSE 0 END")), "excluidos"],
    ],
    where: {
      facturacion_caa_id: { [Op.in]: cabeceraIds },
      estado: 1,
      estado_proceso: { [Op.in]: ESTADOS_PRINCIPALES },
    },
    group: ["facturacion_caa_id"],
    raw: true,
  });

  for (const fila of filas) {
    const pendientes = Number(fila.pendientes || 0);
    const procesados = Number(fila.procesados || 0);
    const errores = Number(fila.errores || 0);
    const excluidos = Number(fila.excluidos || 0);
    mapa.set(fila.facturacion_caa_id, {
      total: pendientes + procesados + errores + excluidos,
      pendientes,
      procesados,
      errores,
      excluidos,
    });
  }
  return mapa;
};

/** Clave única normalizada por ítem dentro de una atención/estado de cuenta. */
export const getDetalleKey = (item) =>
  `${String(item.NumVenta ?? item.num_venta ?? "").trim()}-${String(item.CodigoProducto ?? item.cod_producto ?? "").trim()}`;

export const calcularEstadoCabecera = (detalles) => {
  if (!detalles?.length) {
    return "pendiente";
  }
  if (detalles.every((d) => d.estado_proceso === "excluido")) {
    return "excluido";
  }
  const activos = detalles.filter((d) => d.estado_proceso !== "excluido");
  if (activos.some((d) => d.estado_proceso === "error")) {
    return "error";
  }
  if (activos.every((d) => d.estado_proceso === "procesado")) {
    return "procesado";
  }
  return "pendiente";
};

const normalizarRangoFechasMySQL = (fecha_inicio, fecha_fin) => {
  const fmt = (f, hora) => {
    const s = String(f).trim();
    if (/^\d{8}$/.test(s)) {
      return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${hora}`;
    }
    return s;
  };
  return [fmt(fecha_inicio, "00:00:00"), fmt(fecha_fin, "23:59:59")];
};

const filtrarPorEstadoCuenta = (registros, estado_cuenta) => {
  if (!estado_cuenta) return registros;
  const ec = String(estado_cuenta).trim();
  return registros.filter(
    (item) => !item.NumEC || String(item.NumEC).trim() === ec,
  );
};

export const compararDetalles = (
  detallesBD,
  registrosGo,
  tieneCabeceraPropia,
) => {
  if (detallesBD.length === 0) {
    const origenInicial = tieneCabeceraPropia ? "nuevo" : "externa";
    const data = registrosGo.map((item) => ({
      ...item,
      DetalleId: null,
      EstadoProceso: "pendiente",
      Observacion: null,
      ExisteProducto: null,
      Origen: origenInicial,
      Diferencias: null,
    }));
    return {
      data,
      meta: {
        fuenteBase: "externa",
        tieneCabeceraPropia: Boolean(tieneCabeceraPropia),
        resumen: {
          sinCambios: 0,
          nuevos: tieneCabeceraPropia ? registrosGo.length : 0,
          eliminados: 0,
          modificados: 0,
        },
      },
    };
  }

  const mapaDetallesBD = new Map(detallesBD.map((d) => [getDetalleKey(d), d]));
  const keysGo = new Set();
  let sinCambios = 0;
  let nuevos = 0;
  let eliminados = 0;
  let modificados = 0;

  const data = registrosGo.map((item) => {
    const key = getDetalleKey(item);
    keysGo.add(key);
    const detalleBot = mapaDetallesBD.get(key);

    if (detalleBot) {
      const cantPropia = Number(detalleBot.cantidad ?? 0);
      const cantExterna = Number(item.Cantidad ?? 0);
      const cambioCantidad = cantPropia !== cantExterna;
      if (cambioCantidad) {
        modificados++;
      } else {
        sinCambios++;
      }
      return {
        ...item,
        DetalleId: detalleBot.id,
        EstadoProceso: detalleBot.estado_proceso || "pendiente",
        Observacion: detalleBot.observacion || null,
        ExisteProducto: detalleBot.existe_producto ?? null,
        Origen: "propia",
        Diferencias: cambioCantidad
          ? {
              cantidad: { propia: detalleBot.cantidad, externa: item.Cantidad },
            }
          : null,
      };
    }

    nuevos++;
    return {
      ...item,
      DetalleId: null,
      EstadoProceso: "pendiente",
      Observacion: null,
      ExisteProducto: null,
      Origen: "nuevo",
      Diferencias: null,
    };
  });

  const valorFacturaTotal = registrosGo[0]?.ValorFacturaTotal ?? 0;

  for (const d of detallesBD) {
    if (!keysGo.has(getDetalleKey(d))) {
      eliminados++;
      data.push({
        TipoAtencion: null,
        Paciente: null,
        identificacion: d.doc_paciente,
        NumAtencion: d.num_atencion_go,
        NumEC: d.num_estado_cuenta,
        ValorFacturaTotal: valorFacturaTotal,
        TipoProducto: d.tipo_producto,
        Categoria: d.categoria,
        Cantidad: d.cantidad,
        NumVenta: d.num_venta,
        FechaVenta: d.fecha_venta,
        CodigoProducto: d.cod_producto,
        Producto: d.producto ?? null,
        ValUnitario:
          d.val_unitario !== null && d.val_unitario !== undefined
            ? Number(d.val_unitario)
            : null,
        ValorTotal:
          d.valor_total !== null && d.valor_total !== undefined
            ? Number(d.valor_total)
            : null,
        DetalleId: d.id,
        EstadoProceso: d.estado_proceso || "pendiente",
        Observacion: d.observacion || null,
        ExisteProducto: d.existe_producto ?? null,
        Origen: "eliminado",
        Diferencias: null,
      });
    }
  }

  return {
    data,
    meta: {
      fuenteBase: "propia",
      tieneCabeceraPropia: true,
      resumen: {
        sinCambios,
        nuevos,
        eliminados,
        modificados,
      },
    },
  };
};

const extraerFechaCalendario = (valor) => {
  if (!valor) return null;
  if (typeof valor === "string") {
    const match = valor.trim().match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const parsed = new Date(valor);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor.toISOString().slice(0, 10);
  }
  return null;
};

/**
 * Calcula la prioridad ('Alta' | 'Normal' | 'Baja') según reglas de negocio
 * usando la fecha calendario de Colombia (America/Bogota).
 */
export const calcularPrioridadPaciente = (item, fechaReferencia = new Date()) => {
  const fechaHoyCO = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(fechaReferencia);

  const [anioRef, mesRef, diaRef] = fechaHoyCO.split("-").map(Number);
  const ultimoDiaMes = new Date(Date.UTC(anioRef, mesRef, 0)).getUTCDate();
  const esUltimoDiaMes = diaRef === ultimoDiaMes;

  const fechaEgresoStr = extraerFechaCalendario(item?.FechaEgreso);
  const fechaIngresoStr = extraerFechaCalendario(item?.FechaIngreso);

  // 1. Alta: último día calendario del mes con egreso ese mismo día (todo el día)
  if (esUltimoDiaMes && fechaEgresoStr && fechaEgresoStr === fechaHoyCO) {
    return "Alta";
  }

  // 2. Normal: hospitalizado con Estado de Cuenta activo ('AC') y sin egreso
  if (String(item?.EstadoCuenta ?? "").trim().toUpperCase() === "AC" && !fechaEgresoStr) {
    return "Normal";
  }

  // 3. Baja: estancia corta <= 2 días fuera de la regla Alta
  if (fechaEgresoStr && fechaIngresoStr) {
    const [yE, mE, dE] = fechaEgresoStr.split("-").map(Number);
    const [yI, mI, dI] = fechaIngresoStr.split("-").map(Number);
    const diasEstancia = Math.round(
      (Date.UTC(yE, mE - 1, dE) - Date.UTC(yI, mI - 1, dI)) / 86400000,
    );
    if (diasEstancia >= 0 && diasEstancia <= 2) {
      return "Baja";
    }
  }

  // 4. Fallback para egresos > 2 días fuera del último día del mes
  return "Normal";
};

export const FacturacionCAABotService = {
  async getFacturacionCAAGo(fecha_inicio, fecha_fin) {
    try {
      const facturacionGo = await getPacientesGo(fecha_inicio, fecha_fin);
      if (!facturacionGo) {
        throw new Error("Facturación CAA no encontrada");
      }

      const facturacionBot = await FacturacionCAABot.findAll({
        where: {
          [Op.or]: [
            {
              fecha_egreso: {
                [Op.between]: normalizarRangoFechasMySQL(fecha_inicio, fecha_fin),
              },
            },
            { fecha_egreso: null },
          ],
        },
        include: [{ model: Paciente }],
      });

      const mapaResumenItems = await obtenerResumenItemsPorCabeceras(
        facturacionBot.map((bot) => bot.id),
      );

      const getHeaderKey = (numAtencion, numEstadoCuenta) =>
        `${String(numAtencion ?? "").trim()}_${String(numEstadoCuenta ?? "").trim()}`;

      const mapaBot = new Map(
        facturacionBot.map((bot) => [
          getHeaderKey(bot.num_atencion_go, bot.num_estado_cuenta),
          bot,
        ]),
      );
      const keysEmparejadas = new Set();
      const fechaReferencia = new Date();

      const facturacionGoFormateada = (facturacionGo.recordset || []).map(
        (item) => {
          const key = getHeaderKey(item.NumAtencion, item.NumEstadoCuenta);
          const match = mapaBot.get(key);
          if (match) {
            keysEmparejadas.add(key);
          }
          return {
            ...item,
            Id: item.NumAtencion,
            BotId: match ? match.bot_id : null,
            MaquinaId: match ? match.maquina_id : null,
            NumAtencionIndigo: match ? match.num_atencion_indigo : null,
            FechaEstadoCuenta: item.FechaEstadoCuenta ?? match?.fecha_estado_cuenta ?? null,
            EstadoProceso: match ? match.estado_proceso : "pendiente",
            Prioridad: calcularPrioridadPaciente(item, fechaReferencia),
            Observacion: match ? match.observacion : "",
            Origen: match ? "propia" : "externa",
            EnExterna: true,
            ResumenItems: match
              ? (mapaResumenItems.get(match.id) ?? { ...RESUMEN_ITEMS_VACIO })
              : null,
          };
        },
      );

      for (const bot of facturacionBot) {
        const key = getHeaderKey(bot.num_atencion_go, bot.num_estado_cuenta);
        if (keysEmparejadas.has(key)) continue;

        const estancia =
          bot.fecha_ingreso && bot.fecha_egreso
            ? Math.max(
                0,
                Math.round(
                  (new Date(bot.fecha_egreso) - new Date(bot.fecha_ingreso)) /
                    (1000 * 60 * 60 * 24),
                ),
              )
            : null;

        facturacionGoFormateada.push({
          TipoAtencion: bot.tipo_atencion,
          Identificacion: bot.Paciente?.numero_identificacion ?? null,
          Paciente: bot.Paciente?.nombre ?? null,
          FechaIngreso: bot.fecha_ingreso,
          FechaEgreso: bot.fecha_egreso,
          FechaEstadoCuenta: bot.fecha_estado_cuenta ?? null,
          Estancia: estancia,
          NumAtencion: bot.num_atencion_go,
          NumEstadoCuenta: bot.num_estado_cuenta,
          EstadoCuenta: bot.estado_cuenta ?? null,
          Contrato: null,
          PlanNum: null,
          Id: bot.num_atencion_go,
          BotId: bot.bot_id,
          MaquinaId: bot.maquina_id,
          NumAtencionIndigo: bot.num_atencion_indigo,
          EstadoProceso: bot.estado_proceso,
          Prioridad: bot.prioridad ?? "Normal",
          Observacion: bot.observacion ?? "",
          Origen: "propia",
          EnExterna: false,
          ResumenItems: mapaResumenItems.get(bot.id) ?? { ...RESUMEN_ITEMS_VACIO },
        });
      }

      return facturacionGoFormateada;
    } catch (error) {
      throw new Error("Error al obtener facturación CAA: " + error.message);
    }
  },
  async getDetalleVentasGo(documento, atencion_go, estado_cuenta = null) {
    try {
      console.info(
        `IdPaciente: ${documento}, NumAtencion: ${atencion_go}, EstadoCuenta: ${estado_cuenta ?? "N/A"}`,
      );

      const whereDetalles = {
        doc_paciente: documento,
        num_atencion_go: atencion_go,
        estado: 1,
        ...(estado_cuenta ? { num_estado_cuenta: estado_cuenta } : {}),
      };

      const whereCabecera = {
        num_atencion_go: String(atencion_go),
        ...(estado_cuenta ? { num_estado_cuenta: String(estado_cuenta) } : {}),
      };

      const [detallesBD, cabeceraPropia, detalleVentas] = await Promise.all([
        DetalleFacturacionCAABot.findAll({ where: whereDetalles, raw: true }),
        FacturacionCAABot.findOne({
          where: whereCabecera,
          attributes: [
            "id",
            "paciente_id",
            "maquina_id",
            "bot_id",
            "num_atencion_indigo",
            "num_estado_cuenta",
            "estado_cuenta",
            "estado_proceso",
          ],
          raw: true,
        }),
        getDetalleVentasGo(documento, atencion_go, estado_cuenta),
      ]);

      const registrosGo = filtrarPorEstadoCuenta(
        detalleVentas?.recordset || [],
        estado_cuenta,
      );

      const resultado = compararDetalles(detallesBD, registrosGo, Boolean(cabeceraPropia));
      resultado.meta.cabecera = cabeceraPropia
        ? {
            facturacion_caa_id: cabeceraPropia.id,
            paciente_id: cabeceraPropia.paciente_id,
            maquina_id: cabeceraPropia.maquina_id,
            bot_id: cabeceraPropia.bot_id,
            doc_paciente: String(documento),
            num_atencion_indigo: cabeceraPropia.num_atencion_indigo,
            num_estado_cuenta: cabeceraPropia.num_estado_cuenta,
            estado_cuenta: cabeceraPropia.estado_cuenta,
            estado_proceso: cabeceraPropia.estado_proceso,
          }
        : null;
      return resultado;
    } catch (error) {
      throw new Error("Error al obtener detalle de ventas: " + error.message);
    }
  },
  async createFacturacionCAABot(data) {
    let transaction;
    try {
      const estadoCuenta = String(data?.estado_cuenta ?? "").trim();
      if (estadoCuenta !== "AC") {
        const err = new Error(
          "Solo se pueden guardar registros con estado_cuenta igual a 'AC'",
        );
        err.status = 400;
        throw err;
      }

      const detalleVentasGo = await getDetalleVentasGo(
        data.doc_paciente,
        data.num_atencion_go,
        data.num_estado_cuenta,
      );

      const detalles = filtrarPorEstadoCuenta(
        detalleVentasGo?.recordset || [],
        data.num_estado_cuenta,
      );

      if (!detalles || detalles.length === 0) {
        throw new Error("No se pudo obtener el detalle de la Factura");
      }

      transaction = await sequelize.transaction();

      const paciente = await Paciente.findOrCreate({
        where: { numero_identificacion: String(data.doc_paciente) },
        defaults: {
          nombre: data.nom_paciente,
        },
        transaction,
      });

      const [facturacionCAABot, created] = await FacturacionCAABot.findOrCreate(
        {
          where: {
            num_atencion_go: String(data.num_atencion_go),
            num_estado_cuenta: String(data.num_estado_cuenta),
          },
          defaults: {
            paciente_id: paciente[0].id,
            bot_id: data.bot_id,
            maquina_id: data.maquina_id,
            tipo_atencion: data.tipo_atencion,
            fecha_ingreso: data.fecha_ingreso,
            fecha_egreso: data.fecha_egreso ?? null,
            num_atencion_indigo: data.num_atencion_indigo,
            estado_cuenta: estadoCuenta,
            fecha_estado_cuenta: data.fecha_estado_cuenta ?? null,
            prioridad: data.prioridad || "Normal",
          },
          transaction,
        },
      );

      if (!created) {
        const camposActualizar = {};
        if (facturacionCAABot.num_atencion_indigo !== data.num_atencion_indigo) {
          camposActualizar.num_atencion_indigo = data.num_atencion_indigo;
        }
        if (!facturacionCAABot.paciente_id) {
          camposActualizar.paciente_id = paciente[0].id;
        }
        if (data.prioridad && facturacionCAABot.prioridad !== data.prioridad) {
          camposActualizar.prioridad = data.prioridad;
        }
        if (data.fecha_egreso && !facturacionCAABot.fecha_egreso) {
          camposActualizar.fecha_egreso = data.fecha_egreso;
        }
        if (data.fecha_estado_cuenta && !facturacionCAABot.fecha_estado_cuenta) {
          camposActualizar.fecha_estado_cuenta = data.fecha_estado_cuenta;
        }
        if (facturacionCAABot.estado_cuenta !== estadoCuenta) {
          camposActualizar.estado_cuenta = estadoCuenta;
        }
        if (Object.keys(camposActualizar).length > 0) {
          await FacturacionCAABot.update(camposActualizar, {
            where: { id: facturacionCAABot.id },
            transaction,
          });
        }
      }

      const contadorProductos = new Map();

      const registrosAInsertar = detalles.map((detalle) => {
        // Llave temporal para contar repeticiones en esta venta
        const llave = `${data.num_atencion_go}-${detalle.NumVenta}-${detalle.CodigoProducto}`;
        const consecutivo = (contadorProductos.get(llave) || 0) + 1;
        contadorProductos.set(llave, consecutivo);

        return {
          facturacion_caa_id: facturacionCAABot.id,
          num_venta: detalle.NumVenta,
          num_atencion_go: data.num_atencion_go,
          doc_paciente: data.doc_paciente,
          num_estado_cuenta: data.num_estado_cuenta,
          cod_producto: detalle.CodigoProducto,
          consecutivo: consecutivo, // <--- 1, 2, 3... según repetición
          categoria: detalle.Categoria,
          cantidad: detalle.Cantidad,
          tipo_producto: detalle.TipoProducto,
          fecha_venta: detalle.FechaVenta,
          producto: detalle.Producto ?? null,
          val_unitario: detalle.ValUnitario ?? null,
          valor_total: detalle.ValorTotal ?? null,
          estado: 1,
          existe_producto: 1,
        };
      });

      await DetalleFacturacionCAABot.bulkCreate(registrosAInsertar, {
        updateOnDuplicate: [
          "facturacion_caa_id",
          "num_estado_cuenta",
          "categoria",
          "cantidad",
          "tipo_producto",
          "fecha_venta",
          "producto",
          "val_unitario",
          "valor_total",
          "estado",
          "updatedAt",
        ],
        transaction,
      });

      await transaction.commit();

      return facturacionCAABot;
    } catch (error) {
      if (transaction && !transaction.finished) {
        await transaction.rollback();
      }
      if (error.status) {
        throw error;
      }
      throw new Error("Error al crear facturación CAA: " + error.message);
    }
  },
  async factutasProcesar(maquina_id) {
    try {
      const facturasCAA = await FacturacionCAABot.findAll({
        where: {
          maquina_id,
          estado_cuenta: "AC",
          estado_proceso: {
            [Op.in]: ["pendiente", "error"],
          },
        },
        include: [
          {
            model: DetalleFacturacionCAABot,
            as: "detalles",
            where: {
              estado_proceso: {
                [Op.in]: ["pendiente", "error"],
              },
              estado: 1,
              existe_producto: 1,
            },
          },
        ],
      });
      facturasCAA.forEach((factura) => {
        factura.detalles.forEach((detalle) => {
          if (detalle.categoria) {
            detalle.tipo_producto = ["medicamentos", "insumos"].includes(
              detalle.tipo_producto?.toLowerCase(),
            )
              ? "Medicamentos"
              : "Procedimientos";
          }
        });
      });
      return facturasCAA;
    } catch (error) {
      throw new Error(
        "Error al obtener las facturas a procesar CAA: " + error.message,
      );
    }
  },
  async updateEstadoDetalles(data) {
    const transaction = await sequelize.transaction();

    try {
      const registroDetalleFactura = await DetalleFacturacionCAABot.findOne({
        where: {
          doc_paciente: data.doc_paciente,
          num_atencion_go: data.num_atencion_go,
          num_venta: data.num_venta,
          cod_producto: data.cod_producto,
          estado: 1,
        },
        transaction,
      });

      if (!registroDetalleFactura) {
        throw new Error("Registro de detalle de la factura no encontrado");
      }

      await registroDetalleFactura.update(
        {
          estado_proceso: data.estado,
          observacion: data.mensaje,
        },
        { transaction },
      );

      await transaction.commit();

      return registroDetalleFactura;
    } catch (error) {
      if (!transaction.finished) {
        await transaction.rollback();
      }

      throw new Error(
        `Error al actualizar el estado de la factura: ${error.message}`,
      );
    }
  },
  async updateEstadoCabecera(data) {
    let transaction;
    try {
      const registrosDetalleFactura = await DetalleFacturacionCAABot.findAll({
        where: {
          doc_paciente: data.doc_paciente,
          num_atencion_go: data.num_atencion_go,
          estado: 1,
        },
      });

      const estadoCabecera = calcularEstadoCabecera(registrosDetalleFactura);

      transaction = await sequelize.transaction();

      const registroCabeceraFactura = await FacturacionCAABot.findOne({
        where: {
          paciente_id: data.paciente_id,
          maquina_id: data.maquina_id,
          num_atencion_go: data.num_atencion_go,
        },
        transaction,
      });

      if (!registroCabeceraFactura) {
        throw new Error("Registro de detalle de la factura no encontrado");
      }

      await registroCabeceraFactura.update(
        {
          estado_proceso: estadoCabecera,
        },
        { transaction },
      );

      await transaction.commit();

      return registroCabeceraFactura;
    } catch (error) {
      if (transaction && !transaction.finished) {
        await transaction.rollback();
      }

      throw new Error(
        `Error al actualizar el estado de la factura: ${error.message}`,
      );
    }
  },
  async updateDetallesBot(data) {
    let transaction;
    try {
      const respuestaGo = await getDetalleVentasGo(
        data.documento,
        data.atencion_go,
        data.estado_cuenta,
      );

      transaction = await sequelize.transaction();

      const cabecera = await FacturacionCAABot.findOne({
        where: {
          num_atencion_go: String(data.atencion_go),
          ...(data.estado_cuenta
            ? { num_estado_cuenta: String(data.estado_cuenta) }
            : {}),
        },
        transaction,
      });

      if (!cabecera) {
        throw new Error("No existe encabezado guardado para esta atención");
      }

      const registrosActualizados = filtrarPorEstadoCuenta(
        respuestaGo?.recordset || [],
        cabecera.num_estado_cuenta,
      );

      const detallesActivosDB = await DetalleFacturacionCAABot.findAll({
        where: {
          facturacion_caa_id: cabecera.id,
          estado: 1,
        },
        raw: true,
        transaction,
      });

      const mapaBD = new Map(
        detallesActivosDB.map((r) => [getDetalleKey(r), r]),
      );
      const keysFrescas = new Set(
        registrosActualizados.map((r) => getDetalleKey(r)),
      );

      const idsDesactivar = detallesActivosDB
        .filter((r) => !keysFrescas.has(getDetalleKey(r)))
        .map((r) => r.id);

      if (idsDesactivar.length > 0) {
        await DetalleFacturacionCAABot.update(
          { estado: 0 },
          {
            where: { id: idsDesactivar },
            transaction,
          },
        );
      }

      const nuevosRegistros = registrosActualizados.filter(
        (r) => !mapaBD.has(getDetalleKey(r)),
      );

      if (nuevosRegistros.length > 0) {
        const nuevosFormatted = nuevosRegistros.map((detalle) => ({
          facturacion_caa_id: cabecera.id,
          num_venta: detalle.NumVenta,
          num_atencion_go: detalle.NumAtencion ?? data.atencion_go,
          doc_paciente: detalle.identificacion ?? data.documento,
          num_estado_cuenta: detalle.NumEC ?? cabecera.num_estado_cuenta,
          cod_producto: detalle.CodigoProducto,
          categoria: detalle.Categoria,
          cantidad: detalle.Cantidad,
          tipo_producto: detalle.TipoProducto,
          fecha_venta: detalle.FechaVenta,
          producto: detalle.Producto ?? null,
          val_unitario: detalle.ValUnitario ?? null,
          valor_total: detalle.ValorTotal ?? null,
          estado: 1,
          estado_proceso: "pendiente",
          observacion: null,
          existe_producto: 1,
        }));

        await DetalleFacturacionCAABot.bulkCreate(nuevosFormatted, {
          updateOnDuplicate: [
            "facturacion_caa_id",
            "num_estado_cuenta",
            "categoria",
            "cantidad",
            "tipo_producto",
            "fecha_venta",
            "producto",
            "val_unitario",
            "valor_total",
            "estado",
            "estado_proceso",
            "observacion",
            "existe_producto",
            "updatedAt",
          ],
          transaction,
        });
      }

      const modificados = [];
      for (const goItem of registrosActualizados) {
        const dbItem = mapaBD.get(getDetalleKey(goItem));
        if (!dbItem) continue;
        if (Number(dbItem.cantidad ?? 0) !== Number(goItem.Cantidad ?? 0)) {
          modificados.push({ dbItem, goItem });
        }
      }

      for (const { dbItem, goItem } of modificados) {
        await DetalleFacturacionCAABot.update(
          {
            cantidad: goItem.Cantidad,
            producto: goItem.Producto ?? dbItem.producto,
            val_unitario: goItem.ValUnitario ?? dbItem.val_unitario,
            valor_total: goItem.ValorTotal ?? dbItem.valor_total,
            categoria: goItem.Categoria,
            tipo_producto: goItem.TipoProducto,
            fecha_venta: goItem.FechaVenta,
          },
          { where: { id: dbItem.id }, transaction },
        );
      }

      const detallesVigentes = await DetalleFacturacionCAABot.findAll({
        where: { facturacion_caa_id: cabecera.id, estado: 1 },
        raw: true,
        transaction,
      });
      const nuevoEstadoCabecera = calcularEstadoCabecera(detallesVigentes);
      const resumenItems = resumirDetalles(detallesVigentes);
      if (cabecera.estado_proceso !== nuevoEstadoCabecera) {
        await cabecera.update(
          { estado_proceso: nuevoEstadoCabecera },
          { transaction },
        );
      }

      await transaction.commit();

      const totalDesactivados = idsDesactivar.length;
      const totalInsertados = nuevosRegistros.length;
      const totalModificados = modificados.length;
      const modificado =
        totalDesactivados > 0 || totalInsertados > 0 || totalModificados > 0;

      let mensaje =
        "No se encontraron cambios en los detalles; la información ya está al día.";

      if (modificado) {
        const partes = [];
        if (totalInsertados > 0) partes.push(`${totalInsertados} insertado(s)`);
        if (totalDesactivados > 0)
          partes.push(`${totalDesactivados} desactivado(s)`);
        if (totalModificados > 0)
          partes.push(`${totalModificados} actualizado(s)`);
        mensaje = `Sincronización completada: ${partes.join(", ")}.`;
      }

      return {
        success: true,
        mensaje,
        modificado,
        estadoCabecera: nuevoEstadoCabecera,
        resumenItems,
        metricas: {
          desactivados: totalDesactivados,
          insertados: totalInsertados,
          modificados: totalModificados,
        },
      };
    } catch (error) {
      if (transaction && !transaction.finished) {
        await transaction.rollback();
      }

      throw new Error(
        `Error al actualizar los detalles de la factura: ${error.message}`,
      );
    }
  },
  async updateExistenciaProducto(data) {
    const transaction = await sequelize.transaction();
    try {
      const {
        facturacion_caa_id,
        codigos,
        //estado,
        estado_producto,
        observacion,
      } = data;

      if (!facturacion_caa_id) {
        throw new Error("El parámetro facturacion_caa_id es requerido");
      }

      const listaCodigos = (
        Array.isArray(codigos) ? codigos : codigos ? [codigos] : []
      )
        .map((c) => String(c).trim())
        .filter(Boolean);

      if (listaCodigos.length === 0) {
        await transaction.commit();
        return {
          success: true,
          mensaje: "No se proporcionaron códigos para actualizar",
          actualizados: 0,
        };
      }

      // Preparar campos a actualizar dinámicamente manteniendo retrocompatibilidad
      const camposActualizar = {};

      // 1. Manejo de 'existe_producto': si viene 'estado' se convierte a número (0 o 1).
      // Si no viene 'estado' y tampoco vienen los nuevos campos, se preserva el default histórico (0).
      // if (estado !== undefined) {
      //   camposActualizar.existe_producto = Number(estado);
      // } else if (estado_producto === undefined && observacion === undefined) {
      //   camposActualizar.existe_producto = 0;
      // }

      // 2. Manejo de 'estado_proceso': mapea 'estado_producto' (e.g. 'error', 'pendiente', 'procesado')
      if (estado_producto !== undefined) {
        camposActualizar.estado_proceso = estado_producto;
      }

      // 3. Manejo de 'observacion'
      if (observacion !== undefined) {
        camposActualizar.observacion = observacion;
      }

      const [filasAfectadas] = await DetalleFacturacionCAABot.update(
        camposActualizar,
        {
          where: {
            facturacion_caa_id,
            cod_producto: {
              [Op.in]: listaCodigos,
            },
          },
          transaction,
        },
      );

      await transaction.commit();

      return {
        success: true,
        mensaje: `Se actualizó la existencia de ${filasAfectadas} producto(s) correctamente`,
        actualizados: filasAfectadas,
      };
    } catch (error) {
      if (transaction && !transaction.finished) {
        await transaction.rollback();
      }

      throw new Error(
        `Error al actualizar la existencia de los productos: ${error.message}`,
      );
    }
  },
  async actualizarExclusionDetalles({ ids, accion }) {
    const transaction = await sequelize.transaction();
    try {
      const registros = await DetalleFacturacionCAABot.findAll({
        where: {
          id: { [Op.in]: ids },
          estado: 1,
        },
        raw: true,
        transaction,
      });

      if (!registros.length) {
        const err = new Error("No se encontraron detalles activos para los IDs proporcionados");
        err.status = 404;
        throw err;
      }

      if (accion === "excluir" && registros.some((r) => r.estado_proceso === "procesado")) {
        const err = new Error("No se pueden excluir ítems que ya están en estado 'procesado'");
        err.status = 400;
        throw err;
      }

      const estadoDestino = accion === "excluir" ? "excluido" : "pendiente";
      const idsValidos = registros.map((r) => r.id);

      const [actualizados] = await DetalleFacturacionCAABot.update(
        { estado_proceso: estadoDestino },
        {
          where: {
            id: { [Op.in]: idsValidos },
            estado: 1,
            ...(accion === "desexcluir" ? { estado_proceso: "excluido" } : {}),
          },
          transaction,
        },
      );

      const cabecerasIds = [...new Set(registros.map((r) => r.facturacion_caa_id))];
      let estadoCabecera = null;
      let resumenItems = null;
      for (const cabeceraId of cabecerasIds) {
        const detallesVigentes = await DetalleFacturacionCAABot.findAll({
          where: { facturacion_caa_id: cabeceraId, estado: 1 },
          raw: true,
          transaction,
        });
        estadoCabecera = calcularEstadoCabecera(detallesVigentes);
        resumenItems = resumirDetalles(detallesVigentes);
        await FacturacionCAABot.update(
          { estado_proceso: estadoCabecera },
          { where: { id: cabeceraId }, transaction },
        );
      }

      await transaction.commit();

      return {
        accion,
        estadoDestino,
        actualizados,
        idsActualizados: idsValidos,
        estadoCabecera,
        resumenItems,
      };
    } catch (error) {
      if (transaction && !transaction.finished) {
        await transaction.rollback();
      }
      if (error.status) {
        throw error;
      }
      throw new Error(`Error al actualizar exclusión de detalles: ${error.message}`);
    }
  },
};
