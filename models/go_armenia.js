import { executeQuery } from '../db/go_database.js'

export async function getPacientesGo (fecha_inicio, fecha_fin) {
  try {
    const query = `
            ------ENCABEZADO
            DECLARE @Empresa int
            DECLARE @fecEgrInicio datetime
            DECLARE @fecEgrFin datetime
            DECLARE @Contrato int

            SET @Empresa = 740006
            SET @fecEgrInicio = '${fecha_inicio} 00:00:00'
            SET @fecEgrFin = '${fecha_fin} 23:59:59'
            SET @Contrato = 1039
            
            SELECT 
                BSAE.EncounterClass AS TipoAtencion,
                BSAE.documentNumber AS Identificacion,
                BSAE.Patient AS Paciente,
                BSAE.dateRegister AS FechaIngreso,
                E.dateDischarge AS FechaEgreso,
                BSAE.dateDischarge AS FechaEstadoCuenta,
                DATEDIFF(day, BSAE.dateRegister, E.dateDischarge) AS Estancia,
                BSAE.EncounterNumber AS NumAtencion,
                BSAH.number AS NumEstadoCuenta,
                BSAH.status AS EstadoCuenta,
                C.idContract AS Contrato,
                CP.idPlan AS PlanNum
            FROM BillStateOfAccountEncounters BSAE
                INNER JOIN encounters E WITH (NOLOCK) ON BSAE.idencounter = E.idencounter
                INNER JOIN encounterConfClass ECC WITH (NOLOCK) ON E.idEncounterClass = ECC.idEncounterClass
	            INNER JOIN BillStateOfAccountHeader BSAH WITH (NOLOCK) ON BSAE.idStateOfAccountHeader = BSAH.idStateOfAccountHeader
	            INNER JOIN encounterRecords ER WITH (NOLOCK) ON E.idEncounter = ER.idEncounter
	            INNER JOIN contractplans CP WITH (NOLOCK) ON ER.idPrincipalContract = CP.idContract AND ER.idPrincipalPlan = CP.idPlan
	            INNER JOIN contracts C WITH (NOLOCK) ON CP.idContract = C.idContract
	        WHERE E.idUserCompany = @Empresa 
	            --AND BSAH.status = 'AC'
              AND BSAH.status IN ('AC', 'FC')
	            AND BSAE.documentNumber != ''
	            AND C.idContract = @Contrato
	            AND CP.idPlan != 0
              AND CP.idPlan IN (3600, 3791)
	            AND ECC.idEncounterClassType IN (4/*URGENCIAS*/,5/*HOSPITALIZACION*/)
	            AND (E.dateDischarge BETWEEN @fecEgrInicio AND @fecEgrFin OR E.dateDischarge IS NULL)
	        ORDER BY FechaIngreso DESC;
        `

    const resultado = await executeQuery(query)
    return resultado
  } catch (error) {
    console.error('Error en getPacientesGo:', error.message)
    throw new Error('Error al obtener pacientes: ' + error.message)
  }
}

export async function getDetalleVentasGo (numDoc, numAte, estadoEc = null) {
  try {
    const query = `
            --------DETALLE------
                DECLARE @Empresa int
                DECLARE @NumDoc bigint
                DECLARE @NumAte bigint
                DECLARE @Contrato int
                DECLARE @PlanNum int
                DECLARE @EstadoCuenta int

                SET @Empresa = 740006
                SET @NumDoc = ${numDoc}
                SET @NumAte = ${numAte}
                SET @Contrato = 1039
                SET @PlanNum = 3600
                SET @EstadoCuenta = ${estadoEc !== null ? `${estadoEc}` : 'NULL'}

                SELECT 
                    BSAE.EncounterClass AS TipoAtencion, 
                    BSAE.Patient AS Paciente,
                    BSAE.documentNumber AS identificacion,
                    BSAE.dateRegister AS FechaIngreso,
                    E.dateDischarge AS FechaEgreso, 
                    BSAE.dateDischarge AS FechaEC,
                    DATEDIFF(day, BSAE.dateRegister, E.dateDischarge) AS Estancia,
                    BSAE.EncounterNumber AS NumAtencion,
                    BSAH.number AS NumEC,
                    BSAH.status AS EstadoEC,
                    BSAI.valueTotal AS ValorFacturaTotal, 
                    PT.name AS TipoProducto,
                    BSAPD.categoryName AS Categoria,
                    BSAPD.quantity AS Cantidad,
                    BSAPD.saleNumber AS NumVenta,
                    BSAPD.dateSale AS FechaVenta,
                    BSAPD.codeProduct AS CodigoProducto,
                    BSAPD.nameProduct AS Producto, 
                    BSAPD.value AS ValUnitario,
                    BSAPD.ValueCharges AS ValRecargo,
                    BSAPD.valueDiscount AS ValDescuento,
                    BSAPD.ValueTax AS ValImpuesto,
                    BSAPD.valueNet AS ValorTotal,
                    BSAI.idplan AS PlanNum
                FROM BillStateOfAccountEncounters BSAE
                    INNER JOIN encounters E WITH (NOLOCK) ON BSAE.idencounter = E.idencounter
                    INNER JOIN BillStateOfAccountHeader BSAH WITH (NOLOCK) ON BSAE.idStateOfAccountHeader = BSAH.idStateOfAccountHeader
                    INNER JOIN BillStateOfAccountInvoices BSAI WITH (NOLOCK) ON BSAE.idStateOfAccountHeader = BSAI.idStateOfAccountHeader AND BSAI.isPrincipal = 1
                    INNER JOIN BillStateOfAccountProductDetails BSAPD WITH (NOLOCK) ON BSAE.idStateOfAccountHeader = BSAPD.idStateOfAccountHeader
                    INNER JOIN productTypes PT ON PT.idProductType = BSAPD.idProductType
                    INNER JOIN encounterRecords ER WITH (NOLOCK) ON E.idEncounter = ER.idEncounter
                    INNER JOIN contractplans CP WITH (NOLOCK) ON ER.idPrincipalContract = CP.idContract AND ER.idPrincipalPlan = CP.idPlan
                    INNER JOIN contracts C WITH (NOLOCK) ON CP.idContract = C.idContract 
                WHERE 
                    E.idUserCompany = @Empresa
                    AND BSAE.documentNumber = @NumDoc
                    AND BSAE.EncounterNumber = @NumAte
                    AND C.idContract = @Contrato
                    --AND BSAPD.idPlan = @PlanNum
                    AND BSAPD.idContract != 0
                    AND (@EstadoCuenta IS NULL OR BSAH.number = @EstadoCuenta)
                ORDER BY BSAPD.codeCategory`

    const resultado = await executeQuery(query)
    // console.log('Resultado de detalles desde la DB:', resultado)
    return resultado
  } catch (error) {
    console.error('Error en getDetalleVentasGo:', error.message)
    throw new Error('Error al obtener detalle de ventas: ' + error.message)
  }
}
