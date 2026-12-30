import { getDetalleVentasGo, getPacientesGo } from '../models/go_armenia.js'
import { FacturacionCAABotService } from '../services/facturacion_caa.js'
import { RegistroGeneralController } from './registroGeneral.controller.js'
import { RegistroGeneralService } from '../services/registro-general.js'

export const botArmenia = {
  async getPacientes (req, res) {
    try {
      const { fecha_inicio, fecha_fin } = req.query

      // Validar que las fechas estén presentes
      if (!fecha_inicio || !fecha_fin) {
        return res.status(400).json({ message: 'Se requieren fecha_inicio y fecha_fin en formato YYYYMMDD' })
      }

      // Validar formato YYYYMMDD (8 dígitos, sin separadores)
      const fechaRegex = /^\d{8}$/
      if (!fechaRegex.test(fecha_inicio) || !fechaRegex.test(fecha_fin)) {
        return res.status(400).json({ message: 'Las fechas deben estar en formato YYYYMMDD (sin separadores)' })
      }

      const pacientes = await FacturacionCAABotService.getFacturacionCAAGo(fecha_inicio, fecha_fin)
      res.status(200).json({ status: 'success', data: pacientes.recordset || pacientes })
    } catch (err) {
      console.error('Error en getPacientes:', err)
      return res.status(500).json({ error: err.message || 'Error al obtener datos' })
    }
  },
  async getDetalleVentasGo (req, res) {
    try {
      const { documento, atencion_go, estado_cuenta } = req.query
      // Validar que numDoc y numAte estén presentes
      if (!documento || !atencion_go) {
        return res.status(400).json({ message: 'Se requieren documento y atencion_go como parámetros' })
      }
      const detalleVentas = await FacturacionCAABotService.getDetalleVentasGo(documento, atencion_go, estado_cuenta)
      console.log('Longitud del detalle', detalleVentas.data?.length ?? 0)
      res.status(200).json({ status: 'success', meta: detalleVentas.meta, data: detalleVentas.data })
    } catch (err) {
      console.error('Error en getDetalleVentasGo:', err)
      return res.status(500).json({ error: err.message || 'Error al obtener detalle de ventas' })
    }
  },
  async createFacturacionCAABot (req, res) {
    try {
      const registros = req.body

      const CAMPOS_REQUERIDOS = [
        'bot_id', 'maquina_id', 'doc_paciente', 'nom_paciente', 'tipo_atencion',
        'fecha_ingreso', 'num_atencion_go', 'num_atencion_indigo', 'num_estado_cuenta'
      ]
      const PRIORIDADES_VALIDAS = ['Alta', 'Normal', 'Baja']

      if (!Array.isArray(registros) || registros.length === 0) {
        return res.status(400).json({
          status: 'error',
          message: 'Debe ser una lista de registros con al menos 1 elemento'
        })
      }

      // 1. Validar que ningún registro tenga campos faltantes
      const datosValidos = registros.every(reg =>
        CAMPOS_REQUERIDOS.every(campo => String(reg?.[campo] ?? '').trim() !== '')
      )

      if (!datosValidos) {
        return res.status(400).json({ message: 'Faltan datos requeridos para crear la facturación CAA' })
      }

      const prioridadInvalida = registros.some(
        reg => reg?.prioridad !== undefined && reg?.prioridad !== null && !PRIORIDADES_VALIDAS.includes(reg.prioridad)
      )

      if (prioridadInvalida) {
        return res.status(400).json({
          status: 'error',
          message: "La prioridad debe ser 'Alta', 'Normal' o 'Baja'"
        })
      }

      const estadoCuentaInvalido = registros.some(
        reg => String(reg?.estado_cuenta ?? '').trim() !== 'AC'
      )

      if (estadoCuentaInvalido) {
        return res.status(400).json({
          status: 'error',
          message: "Solo se permiten registros con estado_cuenta igual a 'AC' para guardar en DB Propia"
        })
      }

      // Deduplicar por (num_atencion_go, num_estado_cuenta) conservando la última edición del lote
      const registrosUnicos = [
        ...new Map(
          registros.map(reg => [`${reg.num_atencion_go}-${reg.num_estado_cuenta}`, reg])
        ).values()
      ]

      // 2. Procesar los registros en paralelo
      const data = await Promise.all(
        registrosUnicos.map(reg => FacturacionCAABotService.createFacturacionCAABot(reg))
      )

      return res.status(201).json({
        status: 'success',
        message: 'Facturación CAA creada exitosamente',
        data
      })
    } catch (err) {
      console.error('Error en createFacturacionCAABot:', err)
      return res.status(err.status || 500).json({
        status: 'error',
        message: err.message || 'Error al crear facturación CAA',
        error: err.message || 'Error al crear facturación CAA'
      })
    }
  },
  async factutasProcesarBot (req, res) {
    try {
      const { maquina_id } = req.query
      if (!maquina_id) {
        return res.status(400).json({ message: 'Falta maquina_id para procesar la busqueda em CAA' })
      }

      const taskPending = await FacturacionCAABotService.factutasProcesar(maquina_id)

      const prioridadEstado = {
        pendiente: 1,
        error: 99
      }

      const dataOrdenada = Array.isArray(taskPending)
        ? [...taskPending].sort((a, b) => {
            const pesoA = prioridadEstado[a.estado_proceso] ?? 50
            const pesoB = prioridadEstado[b.estado_proceso] ?? 50
            return pesoA - pesoB
          })
        : taskPending

      res.status(200).json({ status: 'success', data: dataOrdenada })
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Error al obtener las tareas CAA' })
    }
  },
  async updateEstadoDetalles (req, res) {
    try {
      const { paciente_id, doc_paciente, num_atencion_go, num_venta, cod_producto, estado, mensaje } = req.body
      // console.info('Datos recibidos en updateEstadoDetalles:', req.body);
      if (!num_atencion_go || !paciente_id || !num_venta || !doc_paciente || !cod_producto || !estado || !mensaje) {
        return res.status(400).json({ status: 'error', message: 'Faltan datos requeridos para actualizar el estado de detalles de la factura' })
      }

      const response = await FacturacionCAABotService.updateEstadoDetalles({
        paciente_id,
        doc_paciente,
        num_atencion_go,
        num_venta,
        cod_producto,
        estado,
        mensaje
      })

      res.status(200).json({ status: 'success', message: 'Estado de factura actualizado exitosamente', data: response })
    } catch (err) {
      console.error('Error en updateEstadoDetalles:', err)
      return res.status(500).json({ status: 'error', message: err.message || 'Error al actualizar el estado de detalle de la factura' })
    }
  },
  async updateEstadoCabecera (req, res) {
    try {
      const { paciente_id, maquina_id, doc_paciente, num_atencion_go } = req.body
      // console.info('Datos recibidos en updateEstadoCabecera:', req.body);

      if (!paciente_id || !maquina_id || !num_atencion_go || !doc_paciente) {
        return res.status(400).json({ status: 'error', message: 'Faltan datos requeridos para actualizar el estado de la factura' })
      }

      const response = await FacturacionCAABotService.updateEstadoCabecera({ paciente_id, maquina_id, num_atencion_go, doc_paciente })
      res.status(200).json({ status: 'success', message: 'Estado de factura actualizado exitosamente', data: response })
    } catch (err) {
      console.error('Error en updateEstadoCabecera:', err)
      return res.status(500).json({ status: 'error', message: err.message || 'Error al actualizar el estado de la factura' })
    }
  },
  async ejecutarProcesoBot (req, res) {
    const upstreamController = new AbortController()
    const onClientClose = () => {
      if (!res.writableEnded) upstreamController.abort()
    }

    try {
      if (
        !Array.isArray(req.body) ||
        req.body.length === 0 ||
        req.body.some((item) => !item || typeof item !== 'object' || Array.isArray(item))
      ) {
        return res.status(400).json({
          success: false,
          message: 'Se requiere una lista no vacía de cabeceras para ejecutar el RPA'
        })
      }

      const estadoCuentaInvalido = req.body.some(
        (item) => String(item.estado_cuenta ?? item.EstadoCuenta ?? '').trim() !== 'AC'
      )

      if (estadoCuentaInvalido) {
        return res.status(400).json({
          success: false,
          message: "Solo se pueden ejecutar registros con estado_cuenta igual a 'AC'"
        })
      }

      const cabeceras = req.body.map((item) => ({
        Identificacion: item.Identificacion ?? item.identificacion ?? null,
        NumEstadoCuenta: item.NumEstadoCuenta ?? null,
        NumAtencionIndigo: item.NumAtencionIndigo ?? null,
        Paciente: item.Paciente ?? null,
        NumAtencion: item.NumAtencion ?? null,
        EstadoCuenta: String(item.estado_cuenta ?? item.EstadoCuenta).trim()
      }))

      const camposRequeridos = ['Identificacion', 'NumEstadoCuenta', 'NumAtencionIndigo', 'Paciente', 'NumAtencion']
      const faltanCampos = cabeceras.some((cab) =>
        camposRequeridos.some((campo) => String(cab[campo] ?? '').trim() === '')
      )

      if (faltanCampos) {
        return res.status(400).json({
          success: false,
          message: 'Cada registro debe incluir Identificacion, NumEstadoCuenta, NumAtencionIndigo, Paciente y NumAtencion'
        })
      }

      const url = `${process.env.RPA_API_URL}/ejecutar-rpa`
      res.on('close', onClientClose)

      const respuesta = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream'
        },
        body: JSON.stringify(cabeceras),
        signal: upstreamController.signal
      })

      if (!respuesta.ok) {
        const data = await respuesta.json().catch(() => ({}))
        try {
          await RegistroGeneralService.create({
            bot_id: 12,
            maquina_id: 14,
            estado: 'error',
            estado_bot: 'error',
            mensaje: data?.detail || data?.message || 'Error en el bot'
          })
        } catch (errRegistro) {
          console.error('Error registrando ejecución general del RPA:', errRegistro)
        }

        return res.status(respuesta.status).json({
          success: false,
          message: data?.detail || data?.message || 'Error al ejecutar el microservicio RPA',
          error: data
        })
      }

      try {
        await RegistroGeneralService.create({
          bot_id: 12,
          maquina_id: 14,
          estado: 'proceso',
          estado_bot: 'ejecucion',
          mensaje: 'El bot inició el procesamiento correctamente'
        })
      } catch (errRegistro) {
        console.error('Error registrando ejecución general del RPA:', errRegistro)
      }

      if (!respuesta.body) {
        return res.status(502).json({
          success: false,
          message: 'El microservicio RPA no devolvió stream de eventos'
        })
      }

      req.setTimeout?.(0)
      res.setTimeout?.(0)
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      res.setHeader('Cache-Control', 'no-cache, no-transform')
      res.setHeader('Connection', 'keep-alive')
      res.setHeader('X-Accel-Buffering', 'no')
      res.flushHeaders()

      for await (const chunk of respuesta.body) {
        if (res.writableEnded || res.destroyed) break
        res.write(chunk)
      }
    } catch (err) {
      if (upstreamController.signal.aborted) return

      console.error('Error ejecutando proceso RPA:', err)

      if (!res.headersSent) {
        return res.status(500).json({
          success: false,
          message: 'No fue posible comunicarse con el microservicio RPA',
          error: err.message
        })
      }

      if (!res.writableEnded) {
        const eventoError = {
          tipo: 'fin',
          hora: new Date().toTimeString().slice(0, 8),
          nivel: 'error',
          mensaje: 'Se perdió la conexión con el microservicio RPA'
        }
        res.write(`data: ${JSON.stringify(eventoError)}\n\n`)
      }
    } finally {
      res.off?.('close', onClientClose)
      if (res.headersSent && !res.writableEnded) {
        res.end()
      }
    }
  },
  async updateDetallesBot (req, res) {
    try {
      const { documento, atencion_go, estado_cuenta } = req.query
      // Validar que numDoc y numAte estén presentes
      if (!documento || !atencion_go) {
        return res.status(400).json({ message: 'Se requieren documento y atencion_go como parámetros' })
      }
      const response = await FacturacionCAABotService.updateDetallesBot({ documento, atencion_go, estado_cuenta })
      res.status(200).json({ status: 'success', message: response.mensaje, data: response })
    } catch (err) {
      console.error('Error en updateDetallesBot:', err)
      return res.status(500).json({ error: err.message || 'Error al actualizar los detalles de ventas' })
    }
  },
  async updateExistenciaProducto (req, res) {
    try {
      // 1. Extraer los datos enviados desde Python
      const {
        facturacion_caa_id,
        codigos,
        estado,
        estado_producto,
        observacion
      } = req.body

      if (!facturacion_caa_id) {
        return res.status(400).json({
          status: 'error',
          message: 'El campo facturacion_caa_id es requerido'
        })
      }

      // 2. Imprimir en consola de forma clara y legible
      console.log('--- Datos recibidos desde RPA (Actualizar Existencia) ---')
      console.log('Facturacion CAA ID:', facturacion_caa_id)
      console.log('Códigos:', codigos)
      console.log('Estado (existencia):', estado)
      console.log('Estado Producto (proceso):', estado_producto)
      console.log('Observación:', observacion)
      console.log('Payload completo:', JSON.stringify(req.body, null, 2))

      // 3. Actualizar en base de datos mediante el servicio
      const response = await FacturacionCAABotService.updateExistenciaProducto({
        facturacion_caa_id,
        codigos,
        estado,
        estado_producto,
        observacion
      })

      // 4. Responder a Python con código 200
      return res.status(200).json({
        status: 'success',
        message: response.mensaje || 'Existencias actualizadas correctamente',
        data: response
      })
    } catch (err) {
      console.error('Error en updateExistenciaProducto:', err)
      return res.status(500).json({
        status: 'error',
        error: err.message || 'Error al actualizar la existencia de productos'
      })
    }
  },
  async actualizarExclusionDetalles (req, res) {
    try {
      const { ids, accion } = req.body

      if (!Array.isArray(ids)) {
        return res.status(400).json({
          status: 'error',
          message: 'El campo ids debe ser un arreglo no vacío de enteros positivos'
        })
      }

      const idsNormalizados = ids.map((id) => Number(id))
      if (idsNormalizados.some((id) => !Number.isInteger(id) || id <= 0)) {
        return res.status(400).json({
          status: 'error',
          message: 'Todos los ids deben ser enteros positivos'
        })
      }

      const idsUnicos = [...new Set(idsNormalizados)]
      if (!idsUnicos.length) {
        return res.status(400).json({
          status: 'error',
          message: 'Debes proporcionar al menos un id válido'
        })
      }

      if (accion !== 'excluir' && accion !== 'desexcluir') {
        return res.status(400).json({
          status: 'error',
          message: "El campo accion debe ser 'excluir' o 'desexcluir'"
        })
      }

      const response = await FacturacionCAABotService.actualizarExclusionDetalles({
        ids: idsUnicos,
        accion
      })

      return res.status(200).json({
        status: 'success',
        message: `Se actualizaron ${response.actualizados} detalle(s) a estado '${response.estadoDestino}'.`,
        data: response
      })
    } catch (err) {
      console.error('Error en actualizarExclusionDetalles:', err)
      return res.status(err.status || 500).json({
        status: 'error',
        message: err.message || 'Error al actualizar exclusión de detalles'
      })
    }
  }
}
