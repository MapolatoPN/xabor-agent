import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { registrarEndpointFlow } from './mesero-agente/flowEndpoint.js';
import { obtenerEstadoAtencionConversacion } from './services/estadoAtencionConversacion.js';
import { WebSocketServer } from 'ws';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHmac, createHash, timingSafeEqual, randomUUID } from 'crypto';

import { validarEstructuraReglas } from './agent/prompts.js';
import { validarCierresEspeciales } from './services/cierresEspeciales.js';
import {
  registrarPedido,
  emitirPedido,
  actualizarEstadoPedido,
  actualizarEstadoPedidoLegacySinNegocio,
  retirarPedidoDeMemoria,
  obtenerPedidos,
  obtenerPedidoPorId,
  setWsBroadcast,
  setWsBroadcastSuperadmin,
  cargarPedidosDesdeDB,
  confirmarPedidoPendientePago,
  reconciliarEmisionesPendientes,
  convertirPedidoAProgramado,
  reconciliarEmisionesOperacionalesPendientes,
  reconciliarConversionesProgramadasPendientes,
} from './orders/orderManager.js';
import { puedeActivarsePedidoProgramado } from './orders/pagoPorEnlace.js';
import { programadoParaConsulta } from './services/programadosConsulta.js';
import { consultarAgendaProgramados } from './services/agendaProgramados.js';
import { atenderCambioDePagoSobrePendiente, atenderCambioDeFormaEnPedidoLiberado } from './orders/liberarPagoPresencial.js';
import { esDelDiaOperativo } from './orders/diaOperativoDelPedido.js';
import { accesoLegadoPermitido, CODIGO_ACCESO_LEGADO_APAGADO, MENSAJE_ACCESO_LEGADO_APAGADO } from './services/accesoLegado.js';
import { esEntornoProductivo } from './services/entornoProductivo.js';
import { secretosListosParaArrancar } from './services/guardaSecretos.js';
import { capturarErroresAsync, manejadorErroresFinal, vigilarRechazosSinManejar } from './services/erroresAsync.js';
import { setBroadcastAvisoCobroTrasPresencial } from './services/avisoCobroTrasPresencial.js';
import { deleteSession } from './agent/session.js';
import { estadoNuevo as estadoNuevoMesero } from './mesero-agente/ejecutorDeHerramientas.js';
import { setAvisoHistorialChat } from './mesero-agente/entregaDeRespuestas.js';
import { ordenarBandejaChats } from './services/bandejaChats.js';
import { setBroadcastsImpresion, emitirTrabajoImpresion } from './printing/printRouter.js';
import { getPaymentStatus as getPaymentStatusClip } from './services/providers/clipProvider.js';
import { procesarWebhookPago, reconciliarPagosMercadoPago,
         derivarPedidoPorPagoAsentado, reconciliarDerivacionesPendientes,
         verificarYAsentarClip, reconciliarCandidatosClip,
         expirarPagosVencidos, procesarExpiracionProveedorClip,
         reconciliarLegacyClip, marcarEnvejecidosSinTerminalClip } from './services/webhookPagos.js';
import { setEntregaEdge, setAvisoImpresionEdge } from './printing/edgeComanda.js';
import { autorizarDescuento, construirDesgloseDescuentos, redondear } from './services/descuentos.js';
import { promocionesParaMostrador, totalConPromoMostrador, registrarUsoPromosMostrador } from './services/promocionesMostrador.js';
import { reconciliarUsosPromocionesFaltantes } from './services/promoUsosAuditoria.js';
import {
  listarEdges, crearEdge, generarEmparejamiento, canjearEmparejamiento, revocarCredencial,
} from './services/edgeService.js';
import {
  listarImpresoras, crearImpresora, actualizarImpresora,
  listarRutas, crearRuta, eliminarRuta, cambiarImpresoraDeRuta,
  crearTrabajosDeComanda, crearTrabajosDeCancelacion, crearTrabajosDeDocumento, crearTrabajoDePrueba, reimprimirTrabajo, reenviarComandaDePedido,
  trabajosPendientesDeTerminal, cursorDeTrabajo, marcarEntregado, registrarAckDeTerminal,
  registrarInstalacion,
  estadoImpresion, listarTrabajos, setConexionTerminal,
} from './services/impresionService.js';
import { estadoImpresorasNegocio, asignarImpresora, desactivarImpresora, registrarImpresoraParaPrueba, quitarImpresora } from './services/impresionSelfService.js';
import { resumenParaOlvidar, olvidarEquipo } from './services/equiposImpresion.js';
import { rutasFormato } from './printing/formato/rutas.js';
import { rutasActualizacionesEdge, ofrecerActualizacion, registrarEstadoDeActualizacion, versionDeEdge } from './printing/actualizacionesEdge.js';
import {
  DEPENDENCIAS as DEPENDENCIAS_MODULOS, GRUPOS as GRUPOS_MODULOS, PRESETS as PRESETS_MODULOS,
  validarCombinacion, expandirDependencias, describirDependencias, checklistOnboarding,
} from './services/modulosDependencias.js';
import {
  calcularCorteVivo, cerrarCorte, obtenerCorteCerrado, listarCortes, registrarMovimiento,
  ticketCorte, zonaHorariaNegocio, fechaOperativaDe, fechaOperativaHoy, esFechaValida, rangoUtcDeFecha,
  seCobraEnMostrador,
  vistaCorteParaRol,
} from './services/cortesCaja.js';
import {
  fijarFondoCaja, corregirMovimiento, anularMovimiento, listarCorreccionesCaja, CODIGOS_HTTP_CORRECCION,
} from './services/cajaCorrecciones.js';
import { obtenerHistorialPedidos, errorDeRango, rangoDePeriodo } from './services/historialPedidos.js';
import { obtenerReporteVentas, rangoDeReporte, paginaDeReporte } from './services/reporteVentas.js';
import { guardarDecisionColonias } from './services/coloniasVariantes.js';
import { formasCobroDelPOS } from './services/formasCobro.js';
import {
  FORMA_DOLARES, esFormaDolares, configDolares, historialDolares, guardarDolares, leerTipoCambio,
  leerDolaresRecibidos, leerPesosRecibidos, calcularCobroDolares, corregirPagoADolares, salirDeDolares,
  dolaresCobrables, motivoSinDolares, textoCobroEnDolares,
  TIPO_CAMBIO_MIN, TIPO_CAMBIO_MAX, USD_MAX_POR_COBRO,
} from './services/dolares.js';
import {
  ventasDeSemana, ajustesDeSemana, previewAjuste, aplicarAjuste,
  revertirAjuste, csvSemana, TIPOS_AJUSTE, MODOS_AJUSTE,
} from './services/ajustesCierre.js';
import { pool, initDB, obtenerConversacion, obtenerConversacionesRecientes, obtenerPertenenciaConversacion, guardarMensaje, obtenerVentas, obtenerResumenVentas, obtenerPedidosEntregados, setBotPausado, getBotPausado, upsertControlConversacion, confirmarPagoPedido, obtenerPedidosPorActivar, marcarPedidoProgramadoActivado, obtenerPedidosProgramadosPendientes, obtenerLlamadasRecientes, obtenerTranscripcionPorLlamada, obtenerPagosPendientesConLink, guardarFondoCaja, obtenerFondoCaja, seedMenuDesdeJSON, obtenerMenuCompleto, obtenerMenuParaEditor, crearCategoria, actualizarCategoria, eliminarCategoria, crearProducto, actualizarProducto, eliminarProducto, duplicarProducto, obtenerModificadoresProducto, crearGrupoModificador, actualizarGrupoModificador, eliminarGrupoModificador, crearOpcionModificador, actualizarOpcionModificador, eliminarOpcionModificador, guardarSuscripcionPush, obtenerSuscripcionesPush, eliminarSuscripcionPush, actualizarFormaPago, obtenerConfiguracion, actualizarConfiguracion, obtenerNegocioIdPorSlug, negocioEstaActivo, moduloHabilitado, obtenerEstadoModulo, obtenerModulosHabilitados, obtenerCredencialesWhatsappNegocio, obtenerMembresiaUsuarioNegocio, obtenerNegociosDeUsuario, normalizarEmail, crearSolicitudResetPassword, validarTokenReset, restablecerPasswordConToken, obtenerUsuarioPorId, obtenerUsuarioPorEmail, crearUsuarioConPassword, crearMeseroConPin, listarMeserosDelNegocio, listarMeserosEstacion, meseroVigente, verificarPinMesero, esMiembroActivoDelNegocio, obtenerUsuariosDeNegocio, fijarPermisosMembresia, obtenerMembresiaCualquierEstado, actualizarEstadoMembresia, cancelarPedidoActivo, situacionPedidoActivo, registrarDevolucion, registrarFacturaEmitida, obtenerEntregasRepartidor, marcarEstadoEntrega, marcarEntregadoRepartidor, registrarIncidenciaEntrega, TIPOS_INCIDENCIA, obtenerNombreNegocio, crearCampana, registrarEnvioCampana, completarCampana, obtenerCampanas, obtenerDestinatariosCampana, toggleClienteInterno, obtenerDiagnosticoNegocio, obtenerPlanComercial, actualizarPlanComercial, crearProspectoComercial, marcarCorreoProspectoEnviado, obtenerProspectosComerciales, obtenerProspectoComercialPorId, actualizarProspectoComercial, obtenerPagoPorReferenciaInterna, obtenerPagoClipPorId, obtenerPagoClipPorCheckoutId, asentarPagoRealVerificado, obtenerPagoVigentePorFolioClip, existePagoDeLedgerClip, pagosReconciliablesDeProveedor, marcarAnomaliaPago, registrarCandidatoCheckoutClip, listarPagosPorPedido, listarMetodosPagoNegocio, guardarMetodoPagoNegocio, obtenerMetodosPagoDisponibles, invalidarPagosVigentesDePedido, confirmarPagoManual, rechazarPagoManual, obtenerPertenenciaDocumento, obtenerDocumento, marcarDocumentoListo, marcarDocumentoError, eliminarDocumentoRegistro, obtenerPertenenciaCotizacion, obtenerCotizacion, listarCotizaciones, crearCotizacion, actualizarCotizacion, crearDocumentoSaliente } from './services/database.js';
import { listarProveedores, esProveedorValido } from './services/paymentProviders.js';
import { guardarIntegracionPago, listarIntegracionesPago, suspenderIntegracionPago, reactivarIntegracionPago, eliminarCredencialesPago, marcarProveedorPrincipal, probarIntegracionPago, obtenerProveedorPrincipal } from './services/integracionesService.js';
import { crearEnlacePago, SinProveedorPrincipalError, PedidoInvalidoError } from './services/pagosService.js';
import { recalcularItemsDesdeMenu, construirOrdenPOS, POSValidacionError, recordarIdempotencia, reservarIdempotencia } from './services/posEnvios.js';
import { resolverProductoConModificadores, ModificadoresError } from './services/modificadores.js';
import { ordenesPorPersonaHabilitadas } from './services/ordenesPorPersona.js';
import { precuentasDeDivision } from './services/precuentaDivision.js';
import { mensajeEstadoParaCliente } from './services/avisosEstadoPedido.js';
import { guardarArchivo, leerArchivo, obtenerUrlDescarga, eliminarArchivo, driverEsLocal } from './services/almacenamiento.js';
import { validarPdfReal, sanitizarNombreArchivo, procesarDocumentoSaliente } from './services/documentos.js';
import { procesarImagenSaliente, crearRegistroImagenSaliente, MAX_IMAGENES_POR_ENVIO } from './services/imagenes.js';
import { guardarImagenProducto, eliminarImagenProducto, leerImagenProducto, tamanoMaximoBytes as productoImagenMaximoBytes } from './services/imagenesProducto.js';
import { precalentarAlArrancar as precalentarTiendaAlArrancar } from './services/vitrinaTienda.js';
import { extraerTextoPorPagina } from './services/pdfTexto.js';
import { LIMITE_PDF_BYTES, extraerMenuConIA, validarYnormalizarDraft, compararConMenuActual, revalidarConfirmacion } from './services/menuImport.js';
import { importarMenuAtomico } from './services/database.js';
import { activarTakeoverHumano } from './services/database.js';
import { HUMAN_TAKEOVER_MINUTOS } from './channels/whatsapp-meta.js';
import { obtenerMenuNegocio, guardarConfigMenu, guardarImagenMenu, eliminarImagenMenu, eliminarImagenMenuPagina, reordenarImagenesMenu, leerImagenMenu, tamanoMaximoBytes as menuTamanoMaximoBytes } from './services/menuAutomatico.js';
import { obtenerOGenerarPdfCotizacion, marcarCotizacionEnviada } from './services/cotizaciones.js';
import { obtenerSesionPorCotizacion, finalizarSesion } from './services/sesionComercial.js';
import { crearTokenSesion, verificarTokenSesion, crearTokenPreAuth, verificarTokenPreAuth, reemitirTokenSesion } from './services/session.js';
import { sucursalesParaCambio, crearCandadoSucursal } from './services/cambioSucursal.js';
import {
  esSuperadmin, obtenerDashboardSuperadmin, obtenerNegociosParaSuperadmin, obtenerNegocioDetalleSuperadmin,
  crearNegocioCompleto, actualizarEstadoNegocioSuperadmin, actualizarPlanNegocioSuperadmin,
  actualizarModulosNegocioSuperadmin, actualizarChecklistNegocioSuperadmin, obtenerAuditoriaPlataforma,
  obtenerAsistenteIaNegocio, actualizarAsistenteIaNegocio,
  reenviarInvitacion, validarInvitacion, crearPasswordDesdeInvitacion, registrarAuditoriaPlataforma,
  obtenerBotWhatsappActivoNegocio, actualizarBotWhatsappActivoNegocio, obtenerChecklistActivacionBot,
  actualizarDatosNegocioSuperadmin, actualizarAdminNegocioSuperadmin, obtenerInvitacionesNegocio,
  listarModulosDisponibles,
} from './services/database.js';
import {
  obtenerFichaNegocio, actualizarPasoChecklistOperativo, actualizarOnboardingEstado, actualizarImplementacion,
  listarNegociosCentral, crearSesionSoporte, sesionSoporteVigente, cerrarSesionSoporte, listarSesionesSoporte,
} from './services/centralOperaciones.js';
import {
  obtenerIntegracionNegocio, obtenerIntegracionesNegocio, guardarCredencialesCifradas, actualizarEstadoIntegracion,
  suspenderIntegracion, eliminarCredencialesIntegracion, obtenerEstadoIntegracion, completarActivacionWhatsapp,
  guardarCredencialesClip, guardarCredencialesFacturapi, eliminarCredencialesFacturapi,
} from './services/integracionesService.js';
import { crearState, validarYConsumirState } from './services/embeddedSignupState.js';
import { intercambiarCodigoPorToken } from './services/metaEmbeddedSignup.js';
import { versionGraph, versionGraphIgnorada } from './services/metaVersionGraph.js';
import { modoVerificacionNegocio, aplicarVerificacion } from './services/metaVerificacionCallback.js';
import { desconectarWhatsappNegocio, CONFIRMACION_REQUERIDA as CONFIRMACION_DESCONEXION } from './services/metaDesconexion.js';
import { resumenIntegracionesMeta } from './services/metaPanelPlataforma.js';
import { diagnosticarFormularios } from './services/metaFormularios.js';
import { registrarIntentoPendiente, cancelarIntentoPendiente, hayIntentoPendiente, validarIntentoVigente, limpiarIntentoPendiente } from './services/intentoSignupPendiente.js';
import { enviarCorreoInvitacion, enviarCorreoResetPassword, enviarNotificacionNuevoProspecto } from './services/email.js';
import { rateLimitMiddleware } from './services/rateLimit.js';
import { conIdentidadDePedido } from './services/eventosPanel.js';
import { revisarConversacionesEnEspera, ESPERA_POR_DEFECTO_MIN } from './services/rescateConversaciones.js';
import { vencerPausasWhatsapp } from './services/vencimientoPausasWhatsapp.js';
import { enviarDescuentosTrasCierre } from './services/descuentoTrasCierre.js';
import { previsualizarRevisionEnLote, aplicarRevisionEnLote, listaValida as listaRevisionEnLote } from './services/revisionEnLote.js';
import { configurarAvisoRescate } from './services/avisoRescateHumano.js';
import { setBroadcastAvisosPanel, registrarAvisoPanel, listarAvisosPanel, marcarAvisosVistos } from './services/avisosPanel.js';
import { revisarAtencionPendiente } from './services/seguimientoAtencion.js';
import { resolverIntervencionHumana } from './services/asistenciaFormulario.js';
import { registrarRutasTienda } from './services/tiendaRutas.js';
import { registrarRutasTarjetaRewards } from './services/rewardsTarjetaRutas.js';
import { registrarRutasPlantillaOtp } from './services/otpPlantillaWhatsapp.js';
import { registrarRutasProgramaRewards } from './services/rewardsProgramaRutas.js';
import { canalDisponible } from './services/otpProveedores.js';
import { clientesPorTarjeta } from './services/rewardsTarjeta.js';
import { registrarRutasTemporada } from './services/pedidosTemporadaRutas.js';
import { registrarRutasDescuentoTrasCierre } from './services/descuentoTrasCierreRutas.js';
import { registrarRutasCampanasWa } from './services/campanasWaRutas.js';
import { registrarRutasRegistroBasico } from './services/registroBasicoRutas.js';
import { registrarRutasSuscripcionBasicoMp } from './services/suscripcionBasicoMpRutas.js';
import { accesoComercialBasico, SUSCRIPCION_BASICO_VENCIDA } from './services/accesoComercialBasico.js';
import { consultarEstadoComercialBasico } from './services/accesoComercialBasico.js';
import { registrarRutasOnboardingAutoservicio } from './services/onboardingAutoservicio.js';
import { registrarRutasTicketVenta } from './services/ticketVentaRutas.js';
import { iniciarConciliacionBasico } from './services/conciliacionBasicoMp.js';
import { procesarColaCampanas, registrarBajasCampanas, sincronizarEntregas as sincronizarEntregasCampanas } from './services/campanasWa.js';
import { registrarRutasClientesSaneamiento } from './services/clientesSaneamientoRutas.js';
import { registrarRutasAvisoPromociones } from './services/avisoPromocionesRutas.js';
import { registrarRutasLineasEstructuradas } from './services/lineasEstructuradasRutas.js';
import { registrarRutasReporteProductos } from './services/reporteProductosRutas.js';
import { registrarRutasAsistenteRestaurante } from './asistenteRestaurante/rutas.js';
import { envioSoloComoCargo, menuSinEnvios, rechazarEnvioComoProducto, EnvioComoProductoError } from './services/envioComoCargo.js';
import { registrarRutasPersonal, puedeAdministrarPersonal } from './services/personalRutas.js';
import { normalizarGa4Id } from './services/tiendaAnalytics.js';
import { normalizarMetaPixelId } from './services/tiendaMetaPixel.js';
import { registrarRutasCatalogoWhatsapp } from './services/catalogoWhatsappRutas.js';
import { registrarRutasAutofactura } from './services/autofacturaRutas.js';
import { registrarWebhookFacturapi } from './services/facturapiWebhook.js';
import { registrarRutasCancelacionCfdi } from './services/cancelacionCfdi.js';
import { registrarRutasFacturaGlobal } from './services/facturaGlobal.js';
import { asegurarLigaYReciboVenta } from './services/ligasFacturaVenta.js';
import { crearOObtenerAutofactura } from './services/autofacturaService.js';
import { generarMatrizQr } from './services/autofacturaQr.js';
import { esZonaValida, zonasDisponibles, inicioDelDiaEn, TZ_DEFAULT as TZ_PROYECTO } from './services/zonaHoraria.js';
import { obtenerConfigRed, guardarConfigRed, evaluarSolicitudRed, obtenerCentralReparto, CAMPOS_DECLARATIVOS_RED } from './services/redRepartidores.js';
import {
  listarMesas, abrirMesa, obtenerCuenta, agregarItems, enviarComanda, cancelarItem, actualizarNotasItem, cambiarCantidadItem, quitarItemPendiente,
  registrarPago, dividirEnPartesIguales, cerrarCuenta, moverMesa, reabrirCuenta, indicadoresRestaurante,
  revertirVentaCuenta,
  aplicarDescuentoCuenta, quitarDescuentoCuenta, construirTicketCuenta, registrarImpresionTicket,
  estadoDivision, cobrarConsumo, cobrarParteIgual, revertirCobro, liberarCuenta,
} from './services/restauranteService.js';
import {
  MOTIVOS_CANCELACION, resolverMotivo, hayAutorizadores, verificarPinAutorizacion,
  fijarPinAutorizacion, quitarPinAutorizacion, listarAutorizadores, reporteCancelaciones, ROLES_SUPERVISOR,
} from './services/cancelacionesRestaurante.js';
import {
  registrarPrecuentas, estadoCandado, banderasMesas, verificarPersonaCobro, firmaDeConsumo,
  crearAutorizacionRemota, estadoAutorizacionRemota, listarAutorizacionesRemotas, resolverAutorizacionRemota,
} from './services/candadoPrecuenta.js';
import { verificarQuienCambia, reporteBitacoraPrecuenta } from './services/bitacoraCuentas.js';
import { permisosEfectivos, permisoDeRuta, perfilDe, PERMISO_EVENTO_WS, normalizarCambioPermisos, catalogoPermisos } from './services/permisos.js';
import { verifyPasswordAsync } from './services/password.js';
import { tomarLugares, limpiarLlave, purgarLimitesVencidos } from './services/limitesPersistentes.js';
import { cerrarSesion, cargarSesionesRevocadas, purgarSesionesRevocadas } from './services/sesionesRevocadas.js';
// Fase 2 de usuarios (177): entrar con PIN en aparatos dados de alta. Toda
// puerta que valida una sesión del panel llama a sesionDeAparatoValida.
import { sesionDeAparatoValida, aparatoDeLaPeticion } from './services/aparatosPin.js';
import { registrarRutasAparatosPin } from './services/aparatosPinRutas.js';
import { sesion2faVigente } from './services/superadmin2fa.js';
import { registrarRutasSuperadmin2fa } from './services/superadmin2faRutas.js';
import { contextoSuperadmin } from './services/contextoSuperadmin.js';
import { FacturapiNoConfiguradoError, puedeFacturar } from './services/facturapi.js';
import { registrarRutasDocumentosFactura, registrarBitacoraFacturacion, actorDe } from './services/facturacionDocumentos.js';
import {
  asegurarReciboPedido, emitirFacturaPedido, sincronizarRecibo,
  estadoFacturacionNegocio, obtenerConfiguracionFacturacion, guardarConfiguracionFacturacion,
  listarRecibosFacturacion, reconciliarRecibosFacturacion, FacturacionError,
} from './services/facturacionService.js';
import {
  guardarClienteFiscal, listarClientesFiscales, eliminarClienteFiscal,
  obtenerClientesFiscalesPorTelefono, actualizarClienteFiscal,
} from './services/database.js';
import {
  emitirFacturaServicio, listarServiciosFacturacion, reanudarFacturaServicio, reconciliarFacturaServicio,
} from './services/facturacionServicios.js';
import webpush from 'web-push';
import { puedeAdministrarWhatsapp, estadoWhatsappNegocio, accionesFaltantes, traducirErrorMeta } from './services/whatsappAutoservicio.js';
import { vigilarCredencialesWhatsapp, registrarSondaDeNegocio } from './services/vigilanciaCredencialWhatsapp.js';
import { FALTANTE_CREDENCIAL } from './services/credencialWhatsappPolitica.js';
import whatsappRouter, { iniciarContinuidadWA, enviarMensaje, enviarDocumento, enviarImagenBuffer, setWsBroadcastWA, setWsBroadcastSuperadminWA, procesarAceptacionTokenRepartidor, consultarOfertaRepartidor } from './channels/whatsapp-meta.js'; // Meta Cloud API
import rappiRouter, { setWsBroadcastRappi, manejarStockout } from './channels/rappi.js';
import finanzasRouter from './routes/finanzas.js';
import { tickSAT } from './services/satSync.js';
import { guardarCredencialesSAT, obtenerInfoCertSAT, eliminarCredencialesSAT } from './services/satCredentials.js';
import { invalidarCacheCredenciales } from './services/satClient.js';
import { configurarWebhooks, obtenerWebhook, subirCatalogo, construirCatalogoRappi, actualizarSchedule, actualizarEstadoTienda, consultarAprobacionMenu } from './services/rappi-api.js';
import { consultarEstadoPago } from './services/clip-api.js';
import { analizarSemana } from './services/learner.js';
import { enriquecerTodosLosPerfiles, detectarConversacionesAbandonadas, obtenerOportunidadesPendientes } from './services/memory.js';
import { registrarRepartidor, obtenerRepartidorPorToken, obtenerRepartidorPorTelefono, obtenerRepartidores, guardarPushRepartidor, obtenerPushRepartidores, asignarRepartidor, obtenerPedidosParaRepartidor, obtenerPedidosAsignadosARepartidor, obtenerCandidatosRepartidor, eliminarRepartidor, ESTADOS_REPARTIDOR_VALIDOS, cambiarEstadoRepartidor, editarPerfilRepartidor, detectarDuplicadosRepartidor, obtenerResumenRosterRepartidores, obtenerRosterRepartidores, obtenerDetalleRepartidor, obtenerServiciosReparto, obtenerDetalleServicioReparto, obtenerMetricasRedRepartidores, obtenerRankingRepartidores, filasARegistrosCSV } from './services/database.js';

import { readFileSync } from 'fs';
const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

// Config del negocio — se carga desde DB al iniciar y se cachea en memoria
let negocioConfig = {
  nombre: 'Restaurante', nombre_corto: 'NEGOCIO',
  direccion: '', ciudad: '', rfc: '', telefono: '', whatsapp: '', horario: ''
};
async function cargarConfig() {
  const cfg = await obtenerConfiguracion().catch(() => ({}));
  negocioConfig = { ...negocioConfig, ...cfg };
  console.log('[Config] Negocio cargado:', negocioConfig.nombre);
}
export function getConfig() { return negocioConfig; }

// ─── Integraciones en memoria (DB > env var) ─────────────────────────────────
let integracionesCache = {};
async function cargarIntegraciones() {
  const cfg = await obtenerConfiguracion().catch(() => ({}));
  integracionesCache = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (k.startsWith('int_')) integracionesCache[k.slice(4)] = v;
  }
  console.log('[Config] Integraciones cargadas:', Object.keys(integracionesCache).join(', ') || 'ninguna (usando env vars)');
}

// Mapa: clave interna → variable de entorno de respaldo.
// clip_api_key/clip_api_secret (Incidente P0) se retiraron de este mapa a
// propósito: eran la causa raíz de que Clip se resolviera con una única
// cuenta GLOBAL en vez de por negocio. clip-api.js ya no lee de aquí --
// ver integracionesService.js (canal='pagos', proveedor='clip') y la
// ruta PUT /api/superadmin/negocios/:id/integraciones/clip.
const ENV_MAP = {
  wa_token:          'WHATSAPP_TOKEN',
  wa_phone_id:       'WHATSAPP_PHONE_ID',
  wa_verify_token:   'WHATSAPP_VERIFY_TOKEN',
  wa_admin_numero:   'WHATSAPP_ADMIN_NUMERO',
  anthropic_api_key: 'ANTHROPIC_API_KEY',
  vapid_public_key:  'VAPID_PUBLIC_KEY',
  vapid_private_key: 'VAPID_PRIVATE_KEY',
  vapid_email:       'VAPID_EMAIL',
};
export function getIntegracion(clave) {
  return integracionesCache[clave] || process.env[ENV_MAP[clave]] || '';
}
const menuJSON = JSON.parse(readFileSync(join(__dirname, 'data/menu.json'), 'utf-8'));

// ─── Autenticación del panel ──────────────────────────────────────────────────
const PANEL_PASSWORD = process.env.PANEL_PASSWORD || 'xabor2024';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'xabor-admin';
const PANEL_SECRET   = process.env.PANEL_SECRET   || 'xabor-secret-key';

function generarToken(password) {
  return createHmac('sha256', PANEL_SECRET).update(password).digest('hex');
}

const TOKEN_STAFF = generarToken(PANEL_PASSWORD);
const TOKEN_ADMIN = generarToken(ADMIN_PASSWORD);
// Compatibilidad con nombre antiguo
const TOKEN_VALIDO = TOKEN_STAFF;

// Acceso con la contraseña global: apagado en producción (ver
// services/accesoLegado.js). Se decide una vez al arrancar; cambiar la
// variable XABOR_ACCESO_LEGADO en Railway redespliega el servicio.
const ACCESO_LEGADO = accesoLegadoPermitido();
console.log(`[Auth] Acceso con contraseña global: ${ACCESO_LEGADO ? 'ENCENDIDO' : 'apagado'}`);

function getRole(token) {
  if (!ACCESO_LEGADO) return null;
  if (token === TOKEN_ADMIN)  return 'admin';
  if (token === TOKEN_STAFF)  return 'staff';
  return null;
}

function requireAuth(req, res, next) {
  const auth = req.headers['authorization'];
  if (!auth || !auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  const token = auth.slice(7);
  const role  = getRole(token);
  if (!role) return res.status(401).json({ error: 'Token inválido' });
  req.role = role;
  next();
}

function requireAdmin(req, res, next) {
  if (!ACCESO_LEGADO) {
    return res.status(401).json({ error: MENSAJE_ACCESO_LEGADO_APAGADO, code: CODIGO_ACCESO_LEGADO_APAGADO });
  }
  const auth = req.headers['authorization'];
  if (!auth || !auth.startsWith('Bearer ')) return res.status(401).json({ error: 'No autorizado' });
  const token = auth.slice(7);
  if (token !== TOKEN_ADMIN) return res.status(403).json({ error: 'Solo administradores' });
  req.role = 'admin';
  next();
}

// ═══════════════════════════════════════════════════════════════════════════
// ⚠ LEGADO — resolver de negocio por header, SIN autenticación real ─────────
// Confía en un slug que envía el cliente (X-Negocio-Slug) para elegir el
// negocio, sin verificar que quien hace la request tenga permiso alguno
// sobre él. Se conserva únicamente para no romper el panel actual de Nonna
// Maye (que todavía no inicia sesión con el mecanismo nuevo de abajo).
// Aplicado únicamente a las rutas de configuración y menú (GET/PUT /api/config,
// GET /api/menu y /api/admin/menu/*) — no se extiende a WhatsApp, voz, Rappi,
// SAT, pedidos ni impresión.
// REEMPLAZO: requireSesionNegocio (ver abajo) es el mecanismo real — resuelve
// el negocio desde una sesión firmada server-side y verifica membresía en
// usuario_negocios. Migrar las rutas de config/menú a requireSesionNegocio
// es el siguiente paso pendiente (requiere que el panel inicie sesión real).
let negocioPorDefectoIdCache = null;
async function resolverNegocioActualPorDefecto() {
  if (!negocioPorDefectoIdCache) {
    negocioPorDefectoIdCache = await obtenerNegocioIdPorSlug('nonna-maye');
  }
  return negocioPorDefectoIdCache;
}

async function resolverNegocio(req, res, next) {
  const slug = req.headers['x-negocio-slug'];
  if (!slug) {
    req.negocioId = await resolverNegocioActualPorDefecto();
    req.esNegocioPorDefecto = true;
    return next();
  }
  const id = await obtenerNegocioIdPorSlug(slug);
  if (!id) {
    return res.status(404).json({ error: `Negocio no encontrado para slug: ${slug}` });
  }
  req.negocioId = id;
  req.esNegocioPorDefecto = false;
  next();
}

// ═══════════════════════════════════════════════════════════════════════════
// ✅ NUEVO (Fase 2) — autenticación multiempresa real por sesión ────────────
// El negocio autorizado NUNCA se acepta porque el cliente lo envía (ni
// header ni body ni query) — se determina exclusivamente a partir de un
// token de sesión firmado por el servidor (ver services/session.js), y se
// verifica contra la tabla usuario_negocios que el usuario de esa sesión
// realmente pertenece al negocio que la sesión indica.
//
// Uso: app.get('/ruta', requireSesionNegocio(), handler)
//      app.post('/ruta', requireSesionNegocio('admin'), handler)  // exige rol
//
// Jerarquía de roles simple: 'admin' satisface cualquier requerimiento;
// 'staff' solo satisface requerimientos de 'staff' o ninguno.
const JERARQUIA_ROLES = { admin: 2, staff: 1 };

// Sesiones emitidas ANTES de que el usuario restableciera su contraseña
// (migración 042). Las sesiones de Xabor son tokens firmados sin registro
// server-side, así que no hay una lista que borrar: se compara el `iat` del
// token con la marca que dejó el restablecimiento. La membresía ya se
// consulta en cada request, así que esto no agrega ninguna consulta.
// Cambiar la contraseña cierra las sesiones abiertas con la anterior --
// incluida la de quien haya entrado con ella.
function sesionAnteriorAlCambioDePassword(payload, membresia) {
  const marca = membresia?.sesiones_invalidas_antes;
  if (!marca) return false;
  return Number(payload?.iat || 0) < new Date(marca).getTime();
}

function requireSesionNegocio(rolMinimo) {
  return async (req, res, next) => {
    const auth = req.headers['authorization'];
    const tokenBearer = (auth && auth.startsWith('Bearer ')) ? auth.slice(7) : null;
    const token = leerCookieSesion(req) || tokenBearer;
    if (!token) {
      return res.status(401).json({ error: 'No autenticado' });
    }
    const payload = verificarTokenSesion(token);
    if (!payload) {
      return res.status(401).json({ error: 'Sesión inválida o expirada' });
    }

    // Sesión de SOPORTE (Central de Operaciones): un superadmin operando el
    // panel de un negocio ajeno. No hay membresía usuario↔negocio que
    // verificar (por diseño: el superadmin no pertenece al negocio) — en su
    // lugar se re-verifica en CADA request que (1) la sesión siga viva en
    // sesiones_soporte (no cerrada manualmente, no expirada — revocación
    // server-side real, no solo la expiración del HMAC) y (2) el usuario
    // siga siendo superadmin. El negocioId sale EXCLUSIVAMENTE del token
    // firmado — URL/query/body/headers no pueden cambiarlo.
    if (payload.sop === true) {
      const [vigente, esSuper] = await Promise.all([
        sesionSoporteVigente(token),
        esSuperadmin(payload.usuarioId, { iat: payload.iat }),
      ]);
      if (!vigente || !esSuper || vigente.negocio_id !== payload.negocioId) {
        return res.status(401).json({ error: 'Sesión de soporte cerrada o expirada' });
      }
      req.usuarioId = payload.usuarioId;
      req.negocioId = payload.negocioId;
      req.rol = 'admin';
      req.permisos = permisosEfectivos({ rol: 'admin' });
      req.esSoporte = true;
      return next();
    }

    // Verificar que el usuario de la sesión SIGUE perteneciendo al negocio
    // que la sesión indica — no basta con confiar en el token: la membresía
    // pudo revocarse después de emitido.
    const membresia = await obtenerMembresiaUsuarioNegocio(payload.usuarioId, payload.negocioId);
    if (!membresia || !membresia.activo) {
      return res.status(403).json({ error: 'El usuario ya no pertenece a este negocio' });
    }
    if (sesionAnteriorAlCambioDePassword(payload, membresia)) {
      limpiarCookieSesion(res);
      return res.status(401).json({ error: 'Tu contraseña cambió: inicia sesión de nuevo', code: 'SESION_REVOCADA' });
    }

    // Un mesero NO es una cuenta de panel: no tiene correo ni contraseña, así
    // que no puede iniciar sesión por diseño. Esta comprobación es la barrera
    // de fondo -- si alguna vez apareciera una sesión con rol 'mesero' (token
    // viejo, alta manual en base, error futuro), se rechaza aquí en vez de
    // heredar los permisos de staff. Su identidad viaja como meseroUsuarioId
    // + PIN al abrir mesa, nunca como sesión.
    if (membresia.rol === 'mesero') {
      return res.status(403).json({
        error: 'Los meseros no acceden al panel: se identifican con su PIN al abrir una mesa',
        code: 'MESERO_SIN_ACCESO_PANEL',
      });
    }
    // Sesión abierta con PIN en un aparato (177): vale solo con la cookie de
    // ESE aparato, mientras siga dado de alta y la persona siga siendo staff.
    if (!(await sesionDeAparatoValida(req, payload, membresia))) {
      limpiarCookieSesion(res);
      return res.status(401).json({ error: 'Este aparato ya no está dado de alta: entra de nuevo', code: 'APARATO_NO_VIGENTE' });
    }

    if (rolMinimo) {
      const nivelUsuario  = JERARQUIA_ROLES[membresia.rol] || 0;
      const nivelRequerido = JERARQUIA_ROLES[rolMinimo] || 0;
      if (nivelUsuario < nivelRequerido) {
        return res.status(403).json({ error: 'Permiso insuficiente para esta operación' });
      }
    }

    // Gestión de la suscripción y guía de solo lectura aun sin vigencia.
    // No concede acceso a ventas, productos ni administración operativa.
    const esGestionPago = ['/api/suscripciones-basico/estado', '/api/suscripciones-basico/checkout', '/api/suscripciones-basico/cancelar', '/api/onboarding/estado'].includes(req.path);
    if (!esGestionPago && !(await accesoComercialBasico(payload.negocioId))) {
      return res.status(402).json(SUSCRIPCION_BASICO_VENCIDA);
    }
    req.usuarioId = payload.usuarioId;
    req.negocioId = payload.negocioId;
    req.rol = membresia.rol;
    req.membresia = membresia;
    req.permisos = permisosEfectivos(membresia);
    req.aparatoId = payload.apa || null;
    next();
  };
}

// ─── Cookies de sesión (Fase 3) ─────────────────────────────────────────────
// Parseo manual — sin agregar cookie-parser como dependencia nueva. Solo se
// necesita leer/escribir una cookie propia (xabor_sesion), no un parser
// genérico de cookies de terceros.
const COOKIE_SESION = 'xabor_sesion';

function leerCookieSesion(req) {
  const header = req.headers['cookie'];
  if (!header) return null;
  for (const par of header.split(';')) {
    const idx = par.indexOf('=');
    if (idx === -1) continue;
    const nombre = par.slice(0, idx).trim();
    if (nombre !== COOKIE_SESION) continue;
    // decodeURIComponent LANZA con una codificación % inválida («%», «%E0%A4»).
    // Casi todo lo que llama aquí es async (middlewares de sesión, upgrade de
    // /ws/panel y /ws/superadmin), y Express 4 no recoge sus rechazos: UNA
    // petición anónima con `Cookie: xabor_sesion=%` terminaba el proceso. Un
    // token válido nunca lleva «%» (base64url, punto y hex): una cookie que no
    // se puede decodificar es, sin más, una cookie sin sesión. Mismo criterio
    // que la cookie de clientes (clienteAuth.js).
    try { return decodeURIComponent(par.slice(idx + 1).trim()); } catch { return null; }
  }
  return null;
}

function setCookieSesion(res, token) {
  const partes = [
    `${COOKIE_SESION}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${12 * 60 * 60}`, // 12 horas — igual a DURACION_MS en session.js
  ];
  if (process.env.NODE_ENV === 'production') partes.push('Secure');
  res.setHeader('Set-Cookie', partes.join('; '));
}

function limpiarCookieSesion(res) {
  const partes = [`${COOKIE_SESION}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (process.env.NODE_ENV === 'production') partes.push('Secure');
  res.setHeader('Set-Cookie', partes.join('; '));
}

// ═══════════════════════════════════════════════════════════════════════════
// ✅ NUEVO (Fase 3) — puente sesión-nueva / legado para rutas de config y menú
// Intenta primero la sesión nueva (cookie httpOnly, o un Authorization:
// Bearer que sea un token de sesión firmado — no el token admin/staff
// legado). Si se presentó una credencial de sesión nueva pero resulta
// inválida o expirada, se RECHAZA de inmediato — nunca cae al mecanismo
// legado en ese caso, porque eso dejaría colarse a alguien con un token
// viejo o manipulado por la puerta de atrás. Solo cuando no se presentó
// ninguna credencial de sesión nueva (ninguna cookie y, si hay Bearer, es el
// token admin/staff legado) se usa el mecanismo legado como respaldo
// temporal, exactamente como funcionaba antes de esta fase.
//
// PENDIENTE DE ELIMINAR (ver requisito de "compatibilidad temporal"): una
// vez que todos los usuarios del panel inicien sesión con el mecanismo
// nuevo, quitar la rama "⚠ LEGADO" de esta función y las rutas/middlewares
// marcados ⚠ LEGADO (resolverNegocio, requireAuth, requireAdmin, TOKEN_ADMIN,
// TOKEN_STAFF, POST /api/auth/login).
function resolverNegocioSeguro(rolMinimo) {
  return async (req, res, next) => {
    const tokenCookie = leerCookieSesion(req);
    const auth = req.headers['authorization'];
    const tokenBearer = (auth && auth.startsWith('Bearer ')) ? auth.slice(7) : null;
    const esBearerLegado = tokenBearer && (tokenBearer === TOKEN_ADMIN || tokenBearer === TOKEN_STAFF);
    const tokenSesionNueva = tokenCookie || (esBearerLegado ? null : tokenBearer);

    if (tokenSesionNueva) {
      const payload = verificarTokenSesion(tokenSesionNueva);
      if (!payload) {
        // Credencial de sesión nueva presente pero inválida/expirada — no
        // caer al legado silenciosamente.
        return res.status(401).json({ error: 'Sesión inválida o expirada' });
      }
      // Sesión de SOPORTE — mismo contrato que en requireSesionNegocio: sin
      // membresía (por diseño), re-validada server-side en cada request
      // contra sesiones_soporte + privilegio superadmin vivo. negocioId
      // sale solo del token firmado.
      if (payload.sop === true) {
        const [vigente, esSuper] = await Promise.all([
          sesionSoporteVigente(tokenSesionNueva),
          esSuperadmin(payload.usuarioId, { iat: payload.iat }),
        ]);
        if (!vigente || !esSuper || vigente.negocio_id !== payload.negocioId) {
          return res.status(401).json({ error: 'Sesión de soporte cerrada o expirada' });
        }
        const negocioDefaultId = await resolverNegocioActualPorDefecto();
        req.usuarioId = payload.usuarioId;
        req.negocioId = payload.negocioId;
        req.rol = 'admin';
        req.permisos = permisosEfectivos({ rol: 'admin' });
        req.esSoporte = true;
        req.esNegocioPorDefecto = payload.negocioId === negocioDefaultId;
        req.sesionNueva = true;
        return next();
      }
      const membresia = await obtenerMembresiaUsuarioNegocio(payload.usuarioId, payload.negocioId);
      if (!membresia || !membresia.activo) {
        return res.status(403).json({ error: 'El usuario ya no pertenece a este negocio' });
      }
      if (sesionAnteriorAlCambioDePassword(payload, membresia)) {
        limpiarCookieSesion(res);
        return res.status(401).json({ error: 'Tu contraseña cambió: inicia sesión de nuevo', code: 'SESION_REVOCADA' });
      }
      // Mismo candado que en requireSesionNegocio: el rol 'mesero' nunca
      // navega el panel. Su identidad viaja como meseroUsuarioId + PIN.
      if (membresia.rol === 'mesero') {
        return res.status(403).json({
          error: 'Los meseros no acceden al panel: se identifican con su PIN al abrir una mesa',
          code: 'MESERO_SIN_ACCESO_PANEL',
        });
      }
      // Mismo candado que en requireSesionNegocio: una sesión con PIN (177)
      // solo vale en su aparato, vigente, y para staff.
      if (!(await sesionDeAparatoValida(req, payload, membresia))) {
        limpiarCookieSesion(res);
        return res.status(401).json({ error: 'Este aparato ya no está dado de alta: entra de nuevo', code: 'APARATO_NO_VIGENTE' });
      }
      // Permisos por persona (176): una ruta de administrador deja pasar a un
      // staff SOLO si su método + patrón exacto está en RUTAS_POR_PERMISO
      // (services/permisos.js) y esa persona tiene el permiso. Sin req.route
      // (un app.use de prefijo) no se abre nada. req.rol sigue siendo
      // 'staff': lo que la ruta decida por rol dentro no cambia.
      const permisos = permisosEfectivos(membresia);
      if (rolMinimo) {
        const nivelUsuario   = JERARQUIA_ROLES[membresia.rol] || 0;
        const nivelRequerido = JERARQUIA_ROLES[rolMinimo] || 0;
        if (nivelUsuario < nivelRequerido) {
          const permiso = rolMinimo === 'admin' && req.route ? permisoDeRuta(req.method, req.route.path) : null;
          if (!permiso || !permisos.has(permiso)) {
            return res.status(403).json({ error: 'Permiso insuficiente para esta operación' });
          }
          req.permisoConcedido = permiso;
        }
      }
      if (!(await accesoComercialBasico(payload.negocioId))) {
        return res.status(402).json(SUSCRIPCION_BASICO_VENCIDA);
      }
      const negocioDefaultId = await resolverNegocioActualPorDefecto();
      req.usuarioId = payload.usuarioId;
      req.negocioId = payload.negocioId;
      req.rol = membresia.rol;
      req.permisos = permisos;
      req.aparatoId = payload.apa || null;
      req.esNegocioPorDefecto = payload.negocioId === negocioDefaultId;
      req.sesionNueva = true;
      return next();
    }

    // ⚠ LEGADO — sin credencial de sesión nueva, usar token admin/staff + slug
    const role = tokenBearer ? getRole(tokenBearer) : null;
    if (!role) return res.status(401).json({ error: 'No autenticado' });
    if (rolMinimo === 'admin' && role !== 'admin') {
      return res.status(403).json({ error: 'Solo administradores' });
    }
    req.role = role;
    req.sesionNueva = false;
    return resolverNegocio(req, res, next);
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// ESTACIÓN DE MESEROS — acceso operativo por PIN
//
// Flujo separado a propósito del login administrativo: /api/auth/negocio/login
// sigue siendo correo + contraseña y un mesero (sin correo) NO puede entrar
// por ahí. Aquí la identidad es (negocio por slug) + mesero + PIN, y la sesión
// que se emite lleva `est: true`: solo abre la operación de Restaurante.
//
// El negocio SIEMPRE viene del slug de la URL: sin él no hay autenticación
// posible. Dos negocios pueden tener un "Juan" con PIN 1234 y ambos son
// válidos; sin acotar por negocio, un PIN suelto no identifica a nadie.
//
// Decisión sobre enumerar nombres: el selector (/opciones) devuelve los
// nombres de pila de los meseros activos de ESE negocio, sin correos ni
// hashes. Es el mismo dato que cualquiera ve escrito en el gafete dentro del
// local, la lista no revela cuántos empleados administrativos hay ni sus
// identidades, y evita que el mesero teclee su nombre exacto en una tablet
// compartida. Si algún negocio prefiere no publicarla, el login acepta
// igualmente el id sin haber pedido /opciones.
const LIMITE_PIN_INTENTOS = 10;         // por IP+negocio
const VENTANA_PIN_MS = 5 * 60 * 1000;   // 5 minutos
// Fase 1, bloque 2: además del freno por minuto de arriba (en memoria), estos
// límites se guardan en la base (limitesPersistentes.js, migración 145) y
// sobreviven a un despliegue. Cuentan intentos; el que sale bien se devuelve.
const QUINCE_MIN_MS = 15 * 60 * 1000;
const LOGIN_INTENTOS_CUENTA = 5;        // por correo: 5 fallos y 15 min de espera
const LOGIN_INTENTOS_IP = 20;           // por conexión, sume los correos que sume
const PIN_MESERO_INTENTOS = 10;         // por mesero, venga de donde venga (login y abrir mesa)
const PIN_ESTACION_INTENTOS = 20;       // por conexión y negocio: la tablet la usan varios
const MSJ_DEMASIADOS = { error: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.', code: 'DEMASIADOS_INTENTOS' };

// Puerta ÚNICA por la que entra una sesión de estación. Las rutas del panel
// siguen rechazando el rol 'mesero' (ver resolverNegocioSeguro y
// requireSesionNegocio): un mesero solo existe para la operación de mesas.
// En cada request se relee el estado real del mesero y del módulo, así que
// desactivarlo o apagar Restaurante corta la sesión abierta al instante.
function requireOperacionRestaurante(req, res, next) {
  const token = leerCookieSesion(req);
  const payload = token ? verificarTokenSesion(token) : null;
  if (!payload || payload.est !== true) {
    // No es una sesión de estación: se atiende con el flujo normal del panel.
    return requireAuthSeguro(req, res, next);
  }
  (async () => {
    const mesero = await meseroVigente(payload.usuarioId, payload.negocioId);
    if (!mesero) {
      limpiarCookieSesion(res);
      return res.status(403).json({ error: 'Tu acceso de mesero ya no está activo', code: 'MESERO_NO_VIGENTE' });
    }
    if (!(await negocioEstaActivo(payload.negocioId)) || (await obtenerEstadoModulo(payload.negocioId, 'restaurante')) !== 'activo') {
      return res.status(403).json({ error: 'Restaurante no disponible', code: 'RESTAURANTE_NO_DISPONIBLE' });
    }
    if (!(await accesoComercialBasico(payload.negocioId))) {
      return res.status(402).json({ error:'La suscripción requiere atención.', code:'SUSCRIPCION_BASICO_VENCIDA' });
    }
    req.usuarioId = mesero.id;
    req.negocioId = payload.negocioId;
    req.rol = 'mesero';
    req.esMesero = true;
    // Nombre vigente del mesero (releído en cada request, igual que el resto
    // del estado): la estación lo muestra en la barra para que la tablet
    // compartida deje claro quién está trabajando.
    req.meseroNombre = mesero.nombre;
    req.sesionNueva = true;
    next();
  })().catch((e) => {
    console.error('[Estacion] Error validando sesión de mesero:', e.message);
    res.status(500).json({ error: 'Error de sesión' });
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// ✅ NUEVO (Fase 4) — puente sesión-nueva/legado para rutas SIN filtrado por
// negocio_id todavía. Mismo criterio de seguridad que resolverNegocioSeguro
// (sesión nueva inválida se rechaza de inmediato, nunca cae al legado; el
// legado solo aplica cuando no se presentó ninguna credencial nueva), pero
// sin resolver ni exigir negocio — solo autentica, exactamente como hacían
// requireAuth/requireAdmin. Se usa en rutas cuyas tablas subyacentes
// (pedidos, clientes, mensajes, etc.) todavía no tienen negocio_id real
// filtrado — ver auditoría de Fase 4. Reutiliza resolverNegocioSeguro para
// no duplicar la lógica de aceptar/rechazar la credencial; simplemente
// ignora req.negocioId después.
//
// PENDIENTE DE ELIMINAR junto con resolverNegocioSeguro cuando se retire el
// mecanismo legado (ver documentación de compatibilidad temporal).
// Qué puerta usar (regla del dueño, 2026-09-24): el OPERADOR (rol staff)
// solo genera pedidos y opera mesas. requireAuthSeguro queda para eso --
// pedidos, cobro, POS/envíos, mesas y lo que esas pantallas leen (menú,
// métodos de pago, Rewards del cliente, factura al cerrar mesa). Chats,
// caja/corte, historial, cotizaciones, llamadas, compras y Rappi son de
// admin: requireAdminSeguro. Una ruta nueva que no sea de pedidos o mesas
// va con requireAdminSeguro (lo vigila test/fase-permisos-operador.mjs).
function requireAuthSeguro(req, res, next) {
  return resolverNegocioSeguro()(req, res, next);
}
function requireAdminSeguro(req, res, next) {
  return resolverNegocioSeguro('admin')(req, res, next);
}

async function autoemitirReciboSilencioso(negocioId, folio, origen) {
  try {
    // La liga de Xabor ya no depende de que el recibo de Facturapi salga bien
    // (services/ligasFacturaVenta.js); la reconciliación barre lo que quede.
    return await asegurarLigaYReciboVenta(negocioId, folio, origen);
  } catch (e) {
    // El cobro/entrega ya ocurrió y nunca se revierte por una dependencia de
    // facturación. La fila local conserva el error para reintentar con la
    // misma llave idempotente cuando se complete la configuración.
    console.warn(`[Facturacion] autoemisión pendiente ${folio} (${origen}): ${e.codigo || e.message}`);
    return null;
  }
}

// Prepara la liga nativa antes de congelar/imprimir el ticket. No emite CFDI
// ni llama al proveedor: solo crea (o recupera) la liga idempotente y la
// matriz que necesitan Edge y el ticket del navegador. La emisión automática
// del recibo sigue siendo asíncrona y separada del cobro.
async function prepararAutofacturaParaTicket(negocioId, folio, origen = 'ticket') {
  try {
    const cfg = await obtenerConfiguracionFacturacion(negocioId);
    if (!cfg.autoemitir_recibo || cfg.iva_tasa === null || cfg.iva_tasa === undefined || !(await puedeFacturar(negocioId))) return null;
    const portal = await crearOObtenerAutofactura(negocioId, folio);
    if (!portal?.url) return null;
    return { url: portal.url, qr: generarMatrizQr(portal.url) };
  } catch (e) {
    console.warn(`[Autofactura] QR no disponible para ${folio} (${origen}): ${e.codigo || e.message}`);
    return null;
  }
}

// ─── Web Push — VAPID ────────────────────────────────────────────────────────
const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY  || '';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_EMAIL   = process.env.VAPID_EMAIL       || 'mailto:admin@xabor.mx';

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  webpush.setVapidDetails(VAPID_EMAIL, VAPID_PUBLIC, VAPID_PRIVATE);
  console.log('[Push] VAPID configurado');
} else {
  console.warn('[Push] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY no configurados — push desactivado');
}

// negocioId OBLIGATORIO — falla cerrado (Auditoría P0 complementaria,
// push). Reemplaza a enviarPushATodos: nunca envía a nadie sin negocioId
// válido, nunca consulta suscripciones fuera del negocio indicado, y
// valida que el negocio siga activo justo antes de enviar (un negocio
// puede suspenderse después de que ya existan suscripciones guardadas).
// `tag` (opcional) agrupa la notificación en el teléfono (panel/sw.js). Sin
// él, todas comparten 'xabor-pedido' y la siguiente reemplaza a la anterior:
// el aviso de «un cliente necesita a una persona» no puede desaparecer con el
// push genérico del siguiente mensaje de ese mismo cliente.
async function enviarPushANegocio(negocioId, titulo, cuerpo, data = {}, { tag = null } = {}) {
  if (typeof negocioId !== 'string' || !negocioId.trim()) {
    console.warn('[Push] enviarPushANegocio: negocioId inválido u omitido — no se envía a nadie (fail closed)');
    return;
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) { console.log('[Push] VAPID no configurado — omitiendo'); return; }
  if (!(await negocioEstaActivo(negocioId))) {
    console.log(`[Push] Negocio ${negocioId} inactivo/suspendido — envío omitido`);
    return;
  }
  let subs;
  try { subs = await obtenerSuscripcionesPush(negocioId); } catch (e) { console.error('[Push] Error leyendo suscripciones:', e.message); return; }
  console.log(`[Push] Enviando "${titulo}" a ${subs.length} suscripción(es) del negocio`);
  const payload = JSON.stringify({ titulo, cuerpo, data, ...(tag ? { tag: String(tag) } : {}) });
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { auth: sub.auth, p256dh: sub.p256dh } },
        payload
      );
    } catch (e) {
      if (e.statusCode === 410 || e.statusCode === 404) {
        // Suscripción expirada — limpiar (mismo negocio, nunca ajeno)
        await eliminarSuscripcionPush(sub.endpoint, negocioId).catch(() => {});
      } else {
        console.error('[Push] Error enviando notificación:', e.message);
      }
    }
  }
}

// negocioId OBLIGATORIO — mismo criterio que enviarPushANegocio. Sigue
// sin tener llamador real (ver comentario más abajo), se corrige de todos
// modos para que, si algún día se conecta, ya nazca aislada por negocio.
async function enviarPushARepartidores(negocioId, titulo, cuerpo, data = {}) {
  if (typeof negocioId !== 'string' || !negocioId.trim()) {
    console.warn('[Push Repartidor] negocioId inválido u omitido — no se envía a nadie (fail closed)');
    return;
  }
  const vapidPub = getIntegracion('vapid_public_key') || VAPID_PUBLIC;
  const vapidPri = getIntegracion('vapid_private_key') || VAPID_PRIVATE;
  const vapidEmail = getIntegracion('vapid_email') || VAPID_EMAIL;
  if (!vapidPub || !vapidPri) return;
  if (!(await negocioEstaActivo(negocioId))) return;
  try { webpush.setVapidDetails(vapidEmail, vapidPub, vapidPri); } catch {}
  const subs = await obtenerPushRepartidores(negocioId);
  if (!subs.length) return;
  const payload = JSON.stringify({ titulo, cuerpo, data });
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { auth: sub.keys.auth, p256dh: sub.keys.p256dh } },
        payload
      );
    } catch (e) { console.error('[Push Repartidor] Error:', e.message); }
  }
}
export { enviarPushARepartidores };

// Una ruta async que se rechaza ya no termina el proceso para todos los
// negocios: el error va a manejadorErroresFinal (500), y una promesa
// rechazada fuera de una petición se anota (services/erroresAsync.js).
capturarErroresAsync();
vigilarRechazosSinManejar();
const app = express();
// Railway pone la app detrás de un único proxy inverso -- sin esto, req.ip
// devuelve la IP interna del proxy para todas las requests (colapsa el rate
// limit por IP de las rutas de invitación en uno solo compartido por todos
// los usuarios, en vez de uno por cliente real).
app.set('trust proxy', 1);
const server = createServer(app);

// ═══════════════════════════════════════════════════════════════════════════
// ✅ NUEVO — autenticación de terminales de impresión (print-agent) ─────────
// Consulta central de solo lectura: terminales → sucursales → negocios.
// La única identidad que declara el cliente es terminalId + token (nunca
// negocioId ni sucursalId) -- ambos se derivan aquí, exclusivamente desde
// la base de datos, vía el JOIN. negocios.activo existe en el esquema
// (migración 003) -- se valida directamente, no se documenta como ausente.
// terminalId puede venir malformado (no-UUID) desde un cliente hostil: se
// captura el error de sintaxis de Postgres y se trata igual que "no
// encontrado" -- nunca se distingue de cara al cliente.
async function obtenerTerminalParaAutenticacion(terminalId) {
  try {
    const { rows } = await pool.query(`
      SELECT
        t.id      AS terminal_id,
        t.token_hash,
        t.activo  AS terminal_activo,
        t.tipo    AS terminal_tipo,
        s.id      AS sucursal_id,
        s.activo  AS sucursal_activo,
        n.id      AS negocio_id,
        n.activo  AS negocio_activo
      FROM terminales t
      JOIN sucursales s ON s.id = t.sucursal_id
      JOIN negocios n   ON n.id = s.negocio_id
      WHERE t.id = $1
    `, [terminalId]);
    return rows[0] || null;
  } catch (e) {
    // Incluye el caso de terminalId con formato inválido (no-UUID) --
    // Postgres lanza "invalid input syntax for type uuid", se trata igual
    // que "no encontrado". Log seguro: solo el terminalId (identificador
    // interno declarado por el cliente, nunca un secreto), nunca el token.
    console.error(`[PrintAgent] obtenerTerminalParaAutenticacion: error de consulta para terminalId=${terminalId} — ${e.message}`);
    return null;
  }
}

// Se actualiza EXCLUSIVAMENTE al autenticar con éxito -- nunca por un
// trigger genérico (ver migración 010). Un fallo aquí NUNCA invalida una
// autenticación ya correcta -- ver el único llamador, que no lo espera
// antes de responder éxito al agente.
async function marcarUltimaConexionTerminal(terminalId) {
  try {
    await pool.query(`UPDATE terminales SET ultima_conexion = NOW() WHERE id = $1`, [terminalId]);
  } catch (e) {
    console.error(`[PrintAgent] No se pudo actualizar ultima_conexion para terminal=${terminalId}: ${e.message}`);
  }
}

// ─── WebSocket: panel de comandas, Superadmin y print-agents ────────────────
// Tamaño máximo de un mensaje ENTRANTE, para las tres clases de conexión. Sin
// él, ws acepta frames de hasta 100 MiB y los junta en memoria ANTES de que
// ningún manejador los vea -- también en /ws/print-agent, que completa el
// upgrade antes de autenticar la terminal (el límite de 4 KiB del primer
// mensaje, TAMANO_MAXIMO_MENSAJE_AUTH, llega tarde: el frame ya se recibió).
//
// Lo que manda un cliente legítimo (edge/connection.js, edge/impresorasWindows.js):
//   - autenticar_terminal: menos de 4 KiB (y se sigue exigiendo aparte);
//   - latido y ack_impresion: unos cientos de bytes;
//   - impresoras_detectadas, el mayor: el Edge lo sanea a 50 impresoras con
//     nombres de hasta 200 caracteres. Con nombres normales son ~5 KB; con
//     200 caracteres que JSON escapa a 6 bytes cada uno (el peor caso
//     posible), 63,173 bytes. 64 KiB cubre incluso ese caso;
//   - el panel y Superadmin no mandan nada: solo reciben.
// Un frame mayor lo corta ws al leer su cabecera, sin juntar el cuerpo, y
// cierra con 1009. Si el protocolo del Edge gana un mensaje más grande, este
// número se revisa con él: test/fase-print-agent-payload.mjs fija el peor
// caso real contra este límite.
const MAX_PAYLOAD_WS = 64 * 1024;
const wss      = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_WS });

// El canal de voz (/ws/voice, /webhook/voice/start) se retiró el 27-sep-2026
// (scripts/check-voz-retirada.mjs); su ruta WebSocket cae en el rechazo por
// defecto del upgrade, como cualquier otra que no esté en la lista cerrada.

// ═══════════════════════════════════════════════════════════════════════════
// Upgrade con autenticación asíncrona (/ws/panel y /ws/superadmin) ──────────
// Las dos consultan la base ANTES de completar el upgrade, y mientras esperan
// el socket TCP crudo no tiene dueño: Node ya quitó su escucha de 'error' al
// emitir 'upgrade' y ws no pone la suya hasta handleUpgrade. Un reset del
// cliente en esa ventana (una tablet que pierde el Wi-Fi mientras reconecta)
// emitía 'error' sin escucha y TERMINABA el proceso. Y la promesa de la
// autenticación no tenía catch: cualquier excepción dentro de ella era un
// rechazo sin manejar, con el mismo final.
//
// prepararUpgrade toma UN upgrade y da:
//   - la escucha de 'error' del socket, puesta antes de que la autenticación
//     haga su primer await;
//   - rechazar(status, motivo): responde una sola vez, solo si el socket sigue
//     escribible, y lo destruye una sola vez;
//   - aceptar(contextoWS): completa el upgrade una sola vez, si el cliente
//     sigue ahí;
//   - fallo(e): el catch de la promesa. Rechazo genérico 503 y en el log solo
//     el tipo de error: ni la cookie, ni el token, ni el mensaje (un error de
//     parseo puede citar la entrada).
// La autorización NO vive aquí: la decide cada autenticarUpgrade* y aquí solo
// se ejecuta su veredicto.
function prepararUpgrade(req, socket, head, ruta) {
  let resuelto = false;
  socket.on('error', (e) => {
    console.warn(`[WS] upgrade ${ruta}: el socket falló mientras se autenticaba codigo=${e?.code ?? '-'}`);
  });
  const escribible = () => socket.writable && !socket.destroyed;
  const rechazar = (status, motivo) => {
    if (resuelto) return;
    resuelto = true;
    if (escribible()) {
      socket.write(`HTTP/1.1 ${status} ${motivo}\r\nConnection: close\r\n\r\n`);
    } else {
      console.warn(`[WS] upgrade ${ruta}: el cliente se fue antes de la respuesta ${status}`);
    }
    socket.destroy();
  };
  const aceptar = (contextoWS) => {
    if (resuelto) return;
    resuelto = true;
    if (!escribible()) {
      console.warn(`[WS] upgrade ${ruta}: el cliente se fue antes de completar el upgrade`);
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.contextoWS = contextoWS;
      wss.emit('connection', ws, req);
    });
  };
  const fallo = (e) => {
    console.error(`[WS] upgrade ${ruta}: error inesperado al autenticar (${e?.name ?? 'Error'}${e?.code ? ` ${e.code}` : ''}); rechazo genérico 503`);
    rechazar(503, 'Service Unavailable');
  };
  return { rechazar, aceptar, fallo };
}

// ═══════════════════════════════════════════════════════════════════════════
// ✅ NUEVO — autenticación del handshake WebSocket del panel (/ws/panel) ────
// Mismo criterio que requireSesionNegocio/resolverNegocioSeguro (HTTP): el
// negocio NUNCA se acepta porque el cliente lo envía (ni query, ni header,
// ni primer mensaje) — se deriva exclusivamente de la cookie de sesión
// httpOnly xabor_sesion, verificada con verificarTokenSesion (firma, expiración
// y revocación) y luego reconfirmada contra usuario_negocios (la membresía
// pudo revocarse después de emitido el token). Rechaza ANTES de completar el
// upgrade — nunca se abre el socket ni se envía un solo pedido a una
// conexión no autenticada. El socket lo maneja prepararUpgrade (arriba).
async function autenticarUpgradePanel(req, upgrade) {
  const { rechazar, aceptar } = upgrade;

  const token = leerCookieSesion(req);
  if (!token) return rechazar(401, 'Unauthorized');

  const payload = verificarTokenSesion(token); // firma, expiración y revocación
  if (!payload) return rechazar(401, 'Unauthorized');
  if (!payload.usuarioId || !payload.rol) return rechazar(401, 'Unauthorized');
  if (typeof payload.negocioId !== 'string' || !payload.negocioId.trim()) return rechazar(401, 'Unauthorized');

  // Reconfirmar membresía real — no basta con confiar en el token.
  const membresia = await obtenerMembresiaUsuarioNegocio(payload.usuarioId, payload.negocioId);
  if (!membresia || !membresia.activo) return rechazar(403, 'Forbidden');
  if (!JERARQUIA_ROLES[membresia.rol]) return rechazar(403, 'Forbidden'); // rol corrupto/desconocido
  // Misma revocación que en las rutas HTTP: una contraseña restablecida
  // cierra también los WebSocket abiertos con la sesión anterior.
  if (sesionAnteriorAlCambioDePassword(payload, membresia)) return rechazar(401, 'Unauthorized');
  // Una sesión con PIN (177) solo abre el WebSocket desde su aparato vigente.
  if (!(await sesionDeAparatoValida(req, payload, membresia))) return rechazar(401, 'Unauthorized');
  if (!(await accesoComercialBasico(payload.negocioId))) return rechazar(402, 'Payment Required');

  aceptar({
    tipo: 'panel',
    usuarioId: payload.usuarioId,
    negocioId: payload.negocioId,
    rol: membresia.rol, // rol fresco de DB, no el del token (pudo cambiar)
    permisos: permisosEfectivos(membresia), // 176: se releen en cada envío (validarAcceso)
    sucursalId: null,
    terminalId: null,
    validarAcceso: async () => {
      const sesion = verificarTokenSesion(token);
      if (!sesion) return null;
      const actual = await obtenerMembresiaUsuarioNegocio(sesion.usuarioId, sesion.negocioId);
      if (!actual?.activo || !JERARQUIA_ROLES[actual.rol]) return null;
      if (sesionAnteriorAlCambioDePassword(sesion, actual)) return null;
      // Dar de baja el aparato corta también los eventos en vivo (177).
      if (!(await sesionDeAparatoValida(req, sesion, actual))) return null;
      if (!(await accesoComercialBasico(sesion.negocioId))) return null;
      return { rol: actual.rol, permisos: permisosEfectivos(actual) };
    },
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// ✅ NUEVO (Fase C, Red de Repartidores) — autenticación del handshake
// WebSocket de Superadmin (/ws/superadmin). Mismo patrón que
// autenticarUpgradePanel: nunca confía en nada que el cliente envíe, todo
// se deriva de la cookie de sesión httpOnly ya firmada. A diferencia del
// panel, NO exige negocioId de la sesión coincidente con nada -- el
// privilegio de Superadmin es cross-negocio por diseño (mismo criterio que
// requireSuperadmin, HTTP). Rechaza antes de completar el upgrade. El socket
// lo maneja prepararUpgrade.
async function autenticarUpgradeSuperadmin(req, upgrade) {
  const { rechazar, aceptar } = upgrade;

  const token = leerCookieSesion(req);
  if (!token) return rechazar(401, 'Unauthorized');

  const payload = verificarTokenSesion(token);
  if (!payload || !payload.usuarioId) return rechazar(401, 'Unauthorized');

  // Ni soporte, ni estación de meseros, ni una sesión con PIN de aparato (177).
  if (payload.sop === true || payload.est === true || payload.apa) return rechazar(403, 'Forbidden');
  const esSuper = await esSuperadmin(payload.usuarioId, { iat: payload.iat });
  if (!esSuper) return rechazar(403, 'Forbidden');
  // Mismo segundo factor que requireSuperadmin (144). Un fallo de la base no
  // puede quedar como rechazo sin atender en un upgrade async.
  let con2fa = false;
  try { con2fa = await sesion2faVigente(req, { usuarioId: payload.usuarioId, tokenSesion: token }); }
  catch (e) { console.error('[ws/superadmin] Error leyendo el segundo factor:', e.message); return rechazar(503, 'Service Unavailable'); }
  if (!con2fa) return rechazar(403, 'Forbidden');

  aceptar({
    tipo: 'superadmin',
    usuarioId: payload.usuarioId,
    negocioId: null, // cross-negocio a propósito -- ver comentario arriba
    rol: 'superadmin',
    sucursalId: null,
    terminalId: null,
    validarAcceso: async () => {
      const sesion = verificarTokenSesion(token);
      if (!sesion || sesion.sop === true || sesion.est === true || sesion.apa ||
          !(await esSuperadmin(sesion.usuarioId, { iat: sesion.iat })) ||
          !(await sesion2faVigente(req, { usuarioId: sesion.usuarioId, tokenSesion: token }))) return null;
      return { rol: 'superadmin' };
    },
  });
}

// Enrutar conexiones WebSocket por path. LISTA CERRADA y comparación EXACTA:
// solo /ws/panel, /ws/superadmin y /ws/print-agent completan un upgrade, cada
// una con su propia autenticación. Cualquier otra ruta —incluida la raíz "/"
// del print-agent anterior a Edge, retirada el 27-sep-2026— recibe 404 al
// final, ANTES de consultar la base, resolver un negocio o completar el
// upgrade. Nada se normaliza: '/WS/PANEL', '/ws/panel/', '/ws//panel' o
// '/ws/%70anel' no son '/ws/panel'. scripts/check-websocket-lista-cerrada.mjs
// impide reabrir un comodín.
server.on('upgrade', (req, socket, head) => {
  const pathname = String(req.url || '').split('?')[0];

  // Panel y Superadmin se autentican contra la base (async): cada una con su
  // prepararUpgrade y el catch de su promesa (ver prepararUpgrade).
  if (pathname === '/ws/panel') {
    const upgrade = prepararUpgrade(req, socket, head, '/ws/panel');
    autenticarUpgradePanel(req, upgrade).catch(upgrade.fallo);
    return;
  }

  if (pathname === '/ws/superadmin') {
    const upgrade = prepararUpgrade(req, socket, head, '/ws/superadmin');
    autenticarUpgradeSuperadmin(req, upgrade).catch(upgrade.fallo);
    return;
  }

  // ✅ NUEVO — ruta dedicada para print-agents autenticados por terminal.
  // A diferencia del panel (que ya trae su credencial en el handshake vía
  // cookie), el print-agent no tiene cookie -- su credencial llega en el
  // PRIMER MENSAJE post-conexión (ver wss.on('connection') más abajo), así
  // que el upgrade siempre se completa aquí sin autenticar todavía. La
  // conexión queda marcada 'print-agent-pendiente' y no recibe absolutamente
  // nada (ni pedidos, ni snapshot, ni eventos) hasta que el mensaje inicial
  // autentique correctamente o expire el timeout.
  if (pathname === '/ws/print-agent') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.contextoWS = { tipo: 'print-agent-pendiente', usuarioId: null, negocioId: null, rol: null, sucursalId: null, terminalId: null, autenticado: false };
      wss.emit('connection', ws, req);
    });
    return;
  }

  // Rechazo por defecto. Aquí terminaba antes la raíz LEGADO: cualquier ruta
  // desconocida se entregaba, sin credencial, al único negocio con
  // print_agent_legacy_activo = 'true' y se llevaba sus comandas pendientes.
  // Se retiró el 27-sep-2026: en producción solo imprime Edge autenticado y en
  // los despliegues registrados no hubo ni una conexión legado.
  socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  socket.destroy();
});

// negocioId OBLIGATORIO (Auditoría P0 complementaria, push) — antes
// disparaba enviarPushATodos() sin filtrar, incluso desde
// broadcastNegocio() ya aislado por negocio. Ahora: sin negocioId válido
// no se envía nada (fail closed, nunca a todos ni a Nonna Maye como
// relleno), y el contenido se redujo a lo genérico —
// nunca teléfono, texto del mensaje, nombre completo de cliente ni monto.
// El detalle real se consulta dentro del panel ya autenticado.
function dispararPushParaEvento(data, negocioId) {
  if (typeof negocioId !== 'string' || !negocioId.trim()) return;
  if (data.tipo === 'nuevo_pedido') {
    enviarPushANegocio(
      negocioId,
      '🛎 Nuevo pedido',
      'Tienes un nuevo pedido en Xabor',
      {}
    ).catch(() => {});
  }
  if (data.tipo === 'nuevo_mensaje' && data.mensaje?.direccion === 'entrante') {
    enviarPushANegocio(
      negocioId,
      '💬 Nuevo mensaje de WhatsApp',
      'Tienes una conversación nueva en Xabor',
      {}
    ).catch(() => {});
  }
  // Incidente 2-oct: el bot pasó una conversación a una persona. Solo lo emite
  // services/avisoRescateHumano.js, con whatsapp_rescate_humano_v1 encendida.
  // Mismo criterio genérico (ni teléfono ni texto) y con su PROPIO tag: si
  // compartiera 'xabor-pedido', el push del siguiente mensaje lo borraría.
  // Un tag POR CONVERSACIÓN (revisión del 3-oct): con uno solo, el segundo
  // cliente rescatado reemplazaba en el teléfono el aviso del primero. `ref`
  // es opaco (HMAC con sal del proceso, avisoRescateHumano.js), no el teléfono.
  // El texto sirve también al operador, que recibe el push pero no abre Chats
  // (/api/conversaciones es de administrador).
  if (data.tipo === 'rescate_humano') {
    const ref = typeof data.ref === 'string' && /^[a-f0-9]{8,32}$/.test(data.ref) ? data.ref : '';
    enviarPushANegocio(
      negocioId,
      data.prioridad === 'urgente' ? '🚨 URGENTE: atención a un cliente' : '🙋 Un cliente necesita a una persona',
      data.fueraHorario ? 'Dar prioridad al regresar el personal a primera hora; revisar Chats de Xabor'
        : 'Tomar la conversación desde Chats de Xabor',
      {},
      { tag: ref ? `xabor-rescate-${ref}` : 'xabor-rescate' }
    ).catch(() => {});
  }
}

// No existe un envío a TODOS los sockets. Hasta el 27-sep-2026 lo hacía
// broadcast(): recorría wss sin mirar la clase de cada conexión, así que
// llegaba a paneles de cualquier negocio, a Superadmin, a los Edge de otros
// negocios y a las conexiones de /ws/print-agent que todavía no se
// autenticaban (cualquiera, sin credencial, durante sus 5 s de gracia). Sus
// dos últimos emisores eran el actualizar_estado repetido del repartidor
// (el panel del negocio ya lo recibe por broadcastNegocio) y tres eventos
// del webhook de Rappi sin negocio ni consumidor. Cada envío elige ahora una
// clase autenticada y su identidad: broadcastNegocio (panel del negocio),
// broadcastSuperadmin, enviarTrabajoATerminal y broadcastPrintAgentNegocio.
// scripts/check-websocket-lista-cerrada.mjs (sección 8) impide recorrer
// wss.clients sin ese filtro.

// ✅ NUEVO (Fase 7) — broadcast seguro por negocio. Envía EXCLUSIVAMENTE a
// conexiones ws.tipo==='panel' cuyo ws.negocioId coincida exactamente —
// nunca a un print-agent, nunca a otro negocio.
// Fail closed: sin negocioId válido, no envía a nadie. El push
// (dispararPushParaEvento) ahora comparte el mismo negocioId ya validado
// aquí -- ya no es global (Auditoría P0 complementaria).
// Eventos del panel que solo recibe el admin (ver broadcastNegocio).
// aviso_panel (la campanita, services/avisosPanel.js) lleva el teléfono del
// cliente y la campanita es de administrador: tampoco le llega al operador.
const EVENTOS_WS_SOLO_ADMIN = new Set(['nuevo_mensaje', 'bot_pausado', 'documento_actualizado', 'cotizacion_borrador_ia', 'aviso_panel']);

// Permisos por persona (176): un evento de EVENTOS_WS_SOLO_ADMIN le llega a un
// staff solo si tiene el permiso de la pantalla que lo muestra
// (PERMISO_EVENTO_WS: los de Chats con 'chats'). soloAdmin (opción del envío)
// nunca se abre. `restriccion` = null | 'admin' | el tipo de evento.
function restriccionEventoWS(tipo, soloAdmin) {
  if (soloAdmin) return 'admin';
  return EVENTOS_WS_SOLO_ADMIN.has(tipo) ? tipo : null;
}
function puedeRecibirEventoWS(rol, permisos, restriccion) {
  if (!restriccion || rol === 'admin') return true;
  if (restriccion === 'admin') return false;
  const permiso = PERMISO_EVENTO_WS[restriccion];
  return !!permiso && rol === 'staff' && !!permisos?.has?.(permiso);
}

// Cada envío comprueba la sesión y los permisos de su clase; el panel también
// comprueba membresía y suscripción. La cola conserva el orden de eventos.
// Sin mensaje se usa también para cerrar conexiones inactivas revocadas.
function enviarConSesionVigente(client, mensaje, restriccion = null) {
  client.envioPendienteSesion = (client.envioPendienteSesion || Promise.resolve()).then(async () => {
    if (client.readyState !== 1) return;
    const acceso = await client.contextoWS.validarAcceso();
    if (!acceso) { client.close(1008, 'Acceso no vigente'); return; }
    client.rol = acceso.rol;
    if (acceso.permisos) client.permisos = acceso.permisos;
    if (client.readyState !== 1 || !puedeRecibirEventoWS(client.rol, client.permisos, restriccion)) return;
    if (mensaje !== undefined) client.send(mensaje);
  }).catch(e => {
    console.warn('[WS] No se pudo revalidar la sesión:', e?.code || e?.name || 'Error');
    try { client.close(1011, 'No se pudo comprobar el acceso'); } catch { client.terminate(); }
  });
  return client.envioPendienteSesion;
}

// Revalida YA (sin esperar al reloj de 30 s ni a un evento que le toque) cada
// socket del panel de un negocio: el que perdió el acceso se cierra con 1008.
// Lo usan la baja de un aparato y los cambios de acceso o de PIN (177): un
// evento de Chats no le llega a una cajera, así que no sirve de despertador.
function revalidarSocketsNegocio(negocioId) {
  let revisados = 0;
  wss.clients.forEach(client => {
    if (client.readyState !== 1 || client.tipo !== 'panel' || client.negocioId !== negocioId) return;
    enviarConSesionVigente(client);
    revisados++;
  });
  return revisados;
}

export function broadcastNegocio(negocioId, data, opciones = {}) {
  if (typeof negocioId !== 'string' || !negocioId.trim()) {
    console.error(`[WS] broadcastNegocio: negocioId inválido u omitido — no se envía a nadie (fail closed) [tipo=${data?.tipo}]`);
    return 0;
  }
  const negocioIdNorm = negocioId.trim();
  const mensaje = JSON.stringify(data);
  let enviados = 0;
  wss.clients.forEach(client => {
    if (client.readyState !== 1) return; // 1 = OPEN
    if (client.tipo !== 'panel') return;
    if (client.negocioId !== negocioIdNorm) return;
    // opciones.soloAdmin (Fase C, Red de Repartidores): algunos eventos de
    // administración de repartidores no deben llegar a staff aunque
    // comparta la misma conexión /ws/panel que el admin de su negocio --
    // staff nunca administra la red, solo ve la comanda (badge ya
    // existente). Ningún otro tipo de evento usa esta opción todavía.
    if (opciones.soloAdmin && client.rol === 'staff') return;
    // El operador no ve chats ni cotizaciones (solo pedidos y mesas): esos
    // eventos llevan el TEXTO de los mensajes y no deben llegar a su panel
    // aunque comparta /ws/panel con el admin. Los de pedidos sí le llegan.
    // Excepción (176): el staff con el permiso de esa pantalla (Chats).
    const restriccion = restriccionEventoWS(data?.tipo, opciones.soloAdmin);
    if (client.rol === 'staff' && EVENTOS_WS_SOLO_ADMIN.has(data?.tipo) && !puedeRecibirEventoWS(client.rol, client.permisos, restriccion)) return;
    // opciones.sucursalId / opciones.terminalId: reservado para filtros
    // futuros más finos (no usado todavía — no se inventa comportamiento
    // no solicitado en esta fase).
    enviarConSesionVigente(client, mensaje, restriccion);
    enviados++;
  });
  dispararPushParaEvento(data, negocioIdNorm);
  return enviados;
}

// ✅ NUEVO (Fase C, Red de Repartidores) — broadcast global exclusivo para
// Superadmin. A diferencia de broadcastNegocio, NUNCA filtra por negocio a
// propósito (el privilegio de Superadmin es cross-negocio por diseño) --
// pero SÍ sigue exigiendo ws.tipo==='superadmin' (nunca 'panel', 'legacy'
// ni ninguna otra conexión). Los payloads que se envían por aquí deben ser
// siempre mínimos (folio/negocioId/repartidorId) -- nunca teléfonos,
// tokens, credenciales ni datos completos del cliente (ver cada llamador).
export function broadcastSuperadmin(data) {
  const mensaje = JSON.stringify(data);
  let enviados = 0;
  wss.clients.forEach(client => {
    if (client.readyState !== 1) return;
    if (client.tipo !== 'superadmin') return;
    enviarConSesionVigente(client, mensaje);
    enviados++;
  });
  return enviados;
}

// Destino del modo de impresión 'legacy' de printRouter. La raíz WebSocket del
// print-agent legado se retiró el 27-sep-2026, así que ya NO existe ningún
// socket que pueda recibir un trabajo legado: esto no envía nada y lo dice.
// printRouter solo llega aquí si Edge no se hizo cargo de un negocio con
// print_agent_legacy_activo = 'true'; el trabajo queda 'pendiente' en
// impresion_legacy_emitida (visible) en vez de salir por una conexión sin
// credenciales. Ese negocio tiene que imprimir por Edge.
function broadcastPrintAgentLegacy(negocioId, data) {
  console.warn(`[Impresion] modo legado sin destino (raíz WebSocket retirada) negocio=${negocioId || '-'} tipo=${data?.tipo} — el negocio debe imprimir por Edge`);
  return 0;
}

// ✅ NUEVO — broadcast seguro para print-agents autenticados. Exige
// negocioId Y sucursalId (ambos obligatorios aquí, a diferencia de
// broadcastNegocio del panel) -- fail closed si falta cualquiera de los
// dos, sin excepción, sin caer nunca a otro destino ni a broadcastPrintAgentLegacy.
// Envía EXCLUSIVAMENTE a ws.tipo==='print-agent' con ws.autenticado===true
// cuyo negocioId Y sucursalId coincidan exactamente -- nunca a 'panel',
// 'legacy' ni 'print-agent-pendiente' (sin autenticar). TODAVÍA no la
// invoca ningún emisor real de pedidos -- queda definida y disponible
// para la siguiente fase.
function broadcastPrintAgentNegocio(negocioId, sucursalId, data) {
  if (typeof negocioId !== 'string' || !negocioId.trim() || typeof sucursalId !== 'string' || !sucursalId.trim()) {
    console.error(`[PrintAgent] broadcastPrintAgentNegocio: negocioId/sucursalId inválido u omitido — no se envía a nadie (fail closed) [tipo=${data?.tipo}]`);
    return 0;
  }
  const negocioIdNorm = negocioId.trim();
  const sucursalIdNorm = sucursalId.trim();
  const mensaje = JSON.stringify(data);
  let enviados = 0;
  wss.clients.forEach(client => {
    if (client.readyState !== 1) return; // 1 = OPEN
    if (client.tipo !== 'print-agent') return;
    if (!client.autenticado) return;
    if (client.negocioId !== negocioIdNorm) return;
    if (client.sucursalId !== sucursalIdNorm) return;
    client.send(mensaje);
    enviados++;
  });
  // Log seguro: negocio/sucursal/tipo/folio -- nunca cliente, teléfono,
  // dirección, items ni token.
  const folio = data?.pedido?.id || data?.pedido?.folio || data?.folio || null;
  console.log(`[PrintAgent] broadcastPrintAgentNegocio — negocio=${negocioIdNorm} sucursal=${sucursalIdNorm} tipo=${data?.tipo} folio=${folio || '-'} destinatarios=${enviados}`);
  return enviados;
}
export { broadcastPrintAgentNegocio };

// ─── Xabor Edge: entrega de trabajos de impresión ───────────────────────────
//
// Envía un trabajo a la terminal (Edge) DUEÑA de la impresora, no a todas las
// del negocio: cada impresora cuelga de una terminal concreta. El filtro por
// `terminalId` es lo que impide que el Edge de un negocio reciba trabajos de
// otro, y ese id sale de la fila de la impresora, nunca del cliente.
function enviarTrabajoATerminal(terminalId, trabajo) {
  let enviados = 0;
  const mensaje = JSON.stringify({ tipo: 'trabajo_impresion', trabajo });
  wss.clients.forEach(client => {
    if (client.readyState !== 1) return;
    if (client.tipo !== 'print-agent' || !client.autenticado) return;
    if (client.terminalId !== terminalId) return;
    client.send(mensaje);
    enviados++;
  });
  // Log sin payload: lleva nombres de platillos y notas de clientes.
  console.log(`[Edge] trabajo=${trabajo.id} documento=${trabajo.documento} impresora=${trabajo.impresoraNombre} terminal=${terminalId} entregado_a=${enviados}`);
  return enviados;
}

// Da forma al trabajo tal como lo espera el Edge. host/puerto viajan como
// DATOS de configuración: quien abre el socket es el Edge dentro de la LAN,
// jamás este proceso (ver docs/xabor-edge-arquitectura.md, sección SSRF).
function trabajoParaEdge(fila) {
  return {
    id: fila.id,
    documento: fila.documento,
    impresoraId: fila.impresora_id,
    impresoraNombre: fila.impresora_nombre,
    transporte: fila.transporte || 'mock',
    host: fila.host ?? null,
    puerto: fila.puerto ?? null,
    anchoColumnas: fila.ancho_columnas ?? 42,
    // Lo específico del destino según el transporte: para windows_spooler, el
    // nombre con el que Windows conoce la impresora. Va aparte de
    // `impresoraNombre` a propósito -- ese es el nombre VISIBLE, que el dueño
    // puede renombrar en el panel, y `config.spoolerNombre` es el
    // identificador técnico con el que se abre la cola. Hoy coinciden porque
    // el self-service los crea iguales; confiar en esa coincidencia sería un
    // atajo que se rompe la primera vez que alguien renombre su impresora.
    config: fila.config ?? {},
    payload: fila.payload,
  };
}

// Entrega inmediata tras crear los trabajos. Si no hay ningún Edge conectado
// el trabajo se queda en 'pendiente' y saldrá en cuanto uno se conecte: por
// eso la comanda nunca se pierde aunque la PC del restaurante esté apagada.
async function entregarTrabajos(trabajos) {
  for (const t of trabajos) {
    if (!t.terminal_id) continue;
    let fila = t;
    if (fila.transporte === undefined) {
      const { rows } = await pool.query(
        `SELECT transporte, host, puerto, ancho_columnas, config FROM impresoras WHERE id = $1`, [t.impresora_id]);
      fila = { ...t, ...(rows[0] || {}) };
    }
    const enviados = enviarTrabajoATerminal(t.terminal_id, trabajoParaEdge(fila));
    if (enviados > 0) await marcarEntregado(t.id, t.terminal_id);
  }
}

// Tope de cordura para la recuperación al conectar. No es un límite de
// diseño: si un local acumuló más que esto sin imprimir, lo que necesita es
// que alguien mire por qué, no que le entren mil comandas viejas de golpe.
const MAX_RECUPERACION_POR_CONEXION = 500;
const LOTE_RECUPERACION = 50;

async function entregarTrabajosPendientes(ws) {
  let cursor = null;
  let enviados = 0;

  // Se pagina con cursor por (created_at, id). Hace falta porque marcar un
  // trabajo como 'entregado' NO lo saca de la consulta -- entregado sin
  // confirmar sigue siendo trabajo por resolver. Sin cursor, un lote fijo se
  // repetiría en bucle y una cola mayor que el lote dejaría trabajos
  // esperando a la siguiente reconexión, que podía no llegar en toda la noche.
  while (enviados < MAX_RECUPERACION_POR_CONEXION) {
    const lote = await trabajosPendientesDeTerminal(ws.terminalId, { limite: LOTE_RECUPERACION, desde: cursor });
    if (!lote.length) break;

    for (const fila of lote) {
      if (ws.readyState !== 1) return;
      ws.send(JSON.stringify({ tipo: 'trabajo_impresion', trabajo: trabajoParaEdge(fila) }));
      await marcarEntregado(fila.id, ws.terminalId);
      enviados++;
    }
    cursor = cursorDeTrabajo(lote[lote.length - 1]);
    if (lote.length < LOTE_RECUPERACION) break;
  }

  if (enviados) console.log(`[Edge] terminal=${ws.terminalId} recupera ${enviados} trabajo(s) sin confirmar`);
  if (enviados >= MAX_RECUPERACION_POR_CONEXION) {
    console.warn(`[Edge] terminal=${ws.terminalId} superó ${MAX_RECUPERACION_POR_CONEXION} trabajos sin confirmar: revisar por qué estuvo tanto tiempo sin imprimir`);
  }
}

// ─── Consulta de impresoras a un Edge ───────────────────────────────────────
//
// La nube NUNCA manda algo ejecutable: manda `solicitar_impresoras`, sin
// parámetros. El Edge decide cómo consultarle a Windows y responde una lista
// ya saneada. Si mañana cambiara la forma de preguntar (Get-Printer, WMI,
// otra API), no cambia ni un byte de este lado.
//
// La respuesta se empareja por `solicitudId`.
const solicitudesImpresoras = new Map();   // solicitudId -> { resolver, temporizador }
// Veinticinco segundos, MAS que los 20 del Edge (edge/impresorasWindows.js).
//
// Estaban al reves -- nube 6 s, Edge 8 s -- asi que la nube se rendia antes de
// que el equipo terminara de responder. Aunque PowerShell contestara bien en
// el segundo 7, el panel ya habia dado el listado por perdido. Quien espera la
// respuesta no puede rendirse antes que quien la produce; hay una prueba de
// contrato que lo fija.
//
// PERO: 25 s es la vida de la SOLICITUD al Edge, no lo que un request del
// panel espera. Subirlo destapó lo contrario del problema original: el panel
// se quedaba colgado 25 s cuando el equipo no contestaba. La solución no es
// elegir entre los dos males sino separar los dos tiempos -- ver
// ESPERA_INTERACTIVA_MS y la caché de abajo.
const TIMEOUT_IMPRESORAS_MS = 25000;

// Lo que un request interactivo del panel espera por la respuesta del Edge.
// Si en 6 s no llegó, el request responde { estado: 'consultando' } -- que NO
// es un error: la solicitud sigue viva por debajo hasta los 25 s, y cuando el
// resultado llegue (un PowerShell en frío puede tardar ~20 s tras un reboot)
// se guarda en caché para que el siguiente refresh del panel lo encuentre listo.
const ESPERA_INTERACTIVA_MS = 6000;

// Caché del último listado por terminal. Un minuto: las impresoras de Windows
// no cambian a mitad de una sesión de configuración, y así abrir dos veces
// Config → Impresoras no lanza dos PowerShell en el equipo del negocio.
const CACHE_IMPRESORAS_TTL_MS = 60000;
// Un resultado fallido se recuerda mucho menos: lo justo para no martillar al
// equipo con reintentos en cadena, pero dejando reintentar pronto.
const CACHE_IMPRESORAS_TTL_ERROR_MS = 8000;
const cacheImpresoras = new Map();       // terminalId -> { resultado, expira }
// Una sola solicitud viva por terminal: si tres pestañas del panel refrescan a
// la vez, el Edge recibe UNA solicitud (y Windows corre UN PowerShell), no tres.
const solicitudImpresorasEnVuelo = new Map();  // terminalId -> Promise<resultado>

// El listado cacheado deja de valer cuando el Edge se va o vuelve: una
// reconexión suele ser un reinicio del equipo, y tras un reinicio la lista
// puede haber cambiado. También se descarta la solicitud en vuelo -- estaba
// hablando con un socket que ya no existe.
function invalidarCacheImpresoras(terminalId) {
  if (!terminalId) return;
  cacheImpresoras.delete(terminalId);
  solicitudImpresorasEnVuelo.delete(terminalId);
}

// Corta la conexión autenticada de una terminal (revocación). Primero deja de
// contar como autenticada, así socketDeTerminal ya no la encuentra ni recibe
// trabajos aunque el cierre del socket tarde.
function desconectarTerminal(terminalId, motivo) {
  let cortadas = 0;
  for (let s = socketDeTerminal(terminalId); s; s = socketDeTerminal(terminalId)) {
    s.autenticado = false;
    s.terminate();
    cortadas++;
  }
  if (cortadas) console.log(`[Edge] terminal=${terminalId} desconectada: ${motivo}`);
  return cortadas;
}

function socketDeTerminal(terminalId) {
  let encontrado = null;
  wss.clients.forEach((c) => {
    if (encontrado) return;
    if (c.readyState !== 1) return;
    // Mismo predicado que enviarTrabajoATerminal: la identidad del Edge vive
    // en el socket autenticado, no en nada que venga del mensaje.
    if (c.tipo === 'print-agent' && c.autenticado && c.terminalId === terminalId) encontrado = c;
  });
  return encontrado;
}

// Lanza (o reutiliza) LA solicitud al Edge de esta terminal. Vive hasta
// TIMEOUT_IMPRESORAS_MS aunque ningún request del panel la esté esperando ya:
// su resultado -- tardío o no -- se cachea al llegar, y la entrada en vuelo se
// limpia siempre al terminar.
function solicitarImpresorasAlEdge(terminalId, ws) {
  const enVuelo = solicitudImpresorasEnVuelo.get(terminalId);
  if (enVuelo) return enVuelo;

  const promesa = new Promise((resolve) => {
    const solicitudId = randomUUID();
    const temporizador = setTimeout(() => {
      solicitudesImpresoras.delete(solicitudId);
      resolve({ ok: false, conectado: true, impresoras: [],
                error: 'El equipo no respondió a tiempo' });
    }, TIMEOUT_IMPRESORAS_MS);
    temporizador.unref?.();

    solicitudesImpresoras.set(solicitudId, {
      terminalId,
      resolver: (r) => { clearTimeout(temporizador); resolve({ conectado: true, ...r }); },
    });

    try {
      ws.send(JSON.stringify({ tipo: 'solicitar_impresoras', solicitudId }));
    } catch (e) {
      clearTimeout(temporizador);
      solicitudesImpresoras.delete(solicitudId);
      resolve({ ok: false, conectado: false, impresoras: [], error: 'No se pudo hablar con el equipo' });
    }
  }).then((resultado) => {
    // Solo cachear si esta sigue siendo LA solicitud de la terminal: si el
    // Edge se reconectó a mitad, invalidarCacheImpresoras ya la descartó y su
    // resultado describe a un socket que ya no existe.
    if (solicitudImpresorasEnVuelo.get(terminalId) === promesa) {
      solicitudImpresorasEnVuelo.delete(terminalId);
      const ttl = resultado.ok ? CACHE_IMPRESORAS_TTL_MS : CACHE_IMPRESORAS_TTL_ERROR_MS;
      cacheImpresoras.set(terminalId, { resultado, expira: Date.now() + ttl });
    }
    return resultado;
  });

  solicitudImpresorasEnVuelo.set(terminalId, promesa);
  return promesa;
}

// `terminalId` llega YA validado contra el negocio de la sesión por el
// llamador. Esta función no vuelve a decidir de quién es la terminal: su
// única responsabilidad es hablar con el socket.
//
// Contrato de respuesta -- exactamente TRES formas:
//   { ok:true,  conectado:true,  impresoras:[...] }        listado real
//   { estado:'consultando', conectado:true, ... }          aún sin respuesta; NO es error
//   { ok:false, conectado, impresoras:[], error }          fallo con motivo
async function pedirImpresorasATerminal(terminalId) {
  const cacheada = cacheImpresoras.get(terminalId);
  if (cacheada && cacheada.expira > Date.now()) return cacheada.resultado;
  if (cacheada) cacheImpresoras.delete(terminalId);

  const ws = socketDeTerminal(terminalId);
  if (!ws) {
    return { ok: false, conectado: false, impresoras: [],
             error: 'El equipo de impresión no está conectado' };
  }

  const solicitud = solicitarImpresorasAlEdge(terminalId, ws);

  // El request interactivo espera poco; la solicitud, lo que haga falta.
  let venceEspera;
  const espera = new Promise((resolve) => {
    venceEspera = setTimeout(() => resolve({ estado: 'consultando', conectado: true, impresoras: [] }),
                             ESPERA_INTERACTIVA_MS);
    venceEspera.unref?.();
  });
  const resultado = await Promise.race([solicitud, espera]);
  clearTimeout(venceEspera);
  return resultado;
}

// JSON.parse también devuelve null, números, booleanos, cadenas y arreglos.
// Un mensaje del protocolo del print-agent es SIEMPRE un objeto: lo demás no
// se lee (ni para autenticar ni ya autenticado).
function esObjetoJSON(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Mensajes que un Edge ya autenticado puede mandar. Todo lo que necesita
// identidad se toma de `ws` -- el mensaje solo aporta a QUÉ trabajo se
// refiere, y el UPDATE filtra por terminal_id: un Edge no puede confirmar,
// cancelar ni tocar el trabajo de otro aunque conozca su uuid.
async function manejarMensajeDeEdge(ws, raw) {
  let msg;
  try { msg = JSON.parse(raw.toString()); } catch {
    console.warn(`[Edge] mensaje ignorado de terminal=${ws.terminalId}: no es JSON (${raw?.length ?? 0} bytes)`);
    return;
  }
  // Antes, `null` llegaba a `msg.tipo` y lanzaba dentro de este manejador
  // async: una promesa rechazada sin manejador, y Node terminaba el proceso
  // (panel, WhatsApp e impresión de TODOS los negocios). Lo que no es un
  // objeto con `tipo` de texto se ignora sin cerrar la conexión: un Edge que
  // manda algo raro sigue imprimiendo.
  if (!esObjetoJSON(msg)) {
    const forma = msg === null ? 'null' : Array.isArray(msg) ? 'arreglo' : typeof msg;
    console.warn(`[Edge] mensaje ignorado de terminal=${ws.terminalId}: no es un objeto JSON (${forma})`);
    return;
  }
  if (typeof msg.tipo !== 'string') {
    console.warn(`[Edge] mensaje ignorado de terminal=${ws.terminalId}: sin tipo de texto`);
    return;
  }

  if (msg.tipo === 'latido') {
    marcarUltimaConexionTerminal(ws.terminalId);
    return;
  }

  if (msg.tipo === 'actualizacion_estado') {
    registrarEstadoDeActualizacion(ws, msg);
    return;
  }

  if (msg.tipo === 'impresoras_detectadas') {
    const pendiente = solicitudesImpresoras.get(msg.solicitudId);
    // La solicitud tiene que ser de ESTA terminal: un Edge no puede contestar
    // por otro aunque conozca el id de la solicitud.
    if (!pendiente || pendiente.terminalId !== ws.terminalId) return;
    solicitudesImpresoras.delete(msg.solicitudId);
    const lista = Array.isArray(msg.impresoras) ? msg.impresoras : [];
    pendiente.resolver({
      ok: msg.ok === true,
      // Se vuelve a sanear en la nube: que el Edge ya lo haga no es motivo
      // para confiar en lo que llega por el cable.
      impresoras: lista.slice(0, 50).map((i) => ({
        nombre: typeof i?.nombre === 'string' ? i.nombre.slice(0, 200) : '',
        predeterminada: i?.predeterminada === true,
        estado: typeof i?.estado === 'string' ? i.estado.slice(0, 30) : 'desconocido',
      })).filter((i) => i.nombre),
      error: typeof msg.error === 'string' ? msg.error.slice(0, 200) : null,
    });
    return;
  }

  if (msg.tipo === 'ack_impresion') {
    if (typeof msg.trabajoId !== 'string' || !msg.trabajoId) return;
    try {
      const actualizado = await registrarAckDeTerminal(ws.terminalId, {
        trabajoId: msg.trabajoId,
        resultado: msg.resultado,
        error: msg.error,
      });
      if (!actualizado) {
        // Ni existe, ni es suyo, ni estaba en un estado que admita ACK.
        console.warn(`[Edge] ACK rechazado — terminal=${ws.terminalId} trabajo=${msg.trabajoId} resultado=${msg.resultado}`);
        return;
      }
      console.log(`[Edge] ACK terminal=${ws.terminalId} trabajo=${msg.trabajoId} estado=${actualizado.estado} intentos=${actualizado.intentos}`);
    } catch (e) {
      console.error(`[Edge] error procesando ACK de terminal=${ws.terminalId}: ${e.message}`);
    }
    return;
  }

  console.warn(`[Edge] mensaje no reconocido de terminal=${ws.terminalId} tipo=${msg.tipo.slice(0, 60)}`);
}

// Inyectar broadcast en el orderManager, whatsapp y rappi
// negocioId (Incidente P0): setWsBroadcastWA(broadcast) era la fuga en vivo
// confirmada -- cada mensaje de WhatsApp de CUALQUIER negocio se emitía a
// TODOS los paneles conectados. whatsapp-meta.js ahora resuelve negocioId
// por webhook (integraciones_canal) y llama wsBroadcast(negocioId, data)
// con la misma firma que broadcastNegocio.
setWsBroadcast(broadcastNegocio);
setWsBroadcastWA(broadcastNegocio);
setWsBroadcastRappi(broadcastNegocio);
// La campanita del panel: cada aviso guardado llega en vivo al panel abierto
// de SU negocio (solo administradores, ver EVENTOS_WS_SOLO_ADMIN).
setBroadcastAvisosPanel(broadcastNegocio);
// XAB-1130: el aviso «entró el pago del enlace de un pedido que ya se pasó a
// efectivo» sale de asentarPagoRealVerificado (un solo sitio para todos los
// caminos del dinero); aquí solo se le da con qué llegar al panel.
setBroadcastAvisoCobroTrasPresencial(broadcastNegocio);
// Incidente 2-oct (whatsapp_rescate_humano_v1): cuando el agente pasa una
// conversación a una persona, avisarAHumano (canalDelAgente.js) avisa al
// equipo por aquí: panel (y su push, en dispararPushParaEvento) y, solo con
// whatsapp_rescate_aviso_whatsapp_v1, WhatsApp al encargado con el mismo
// envío que el job de rescateConversaciones. Se inyecta para no importar
// whatsapp-meta.js desde el agente.
configurarAvisoRescate({
  broadcastPanel: (negocioId, data) => broadcastNegocio(negocioId, data),
  enviarAvisoWhatsapp: async (numero, texto, negocioId) => {
    const credenciales = await obtenerCredencialesWhatsappNegocio(negocioId);
    if (!credenciales) return;   // sin integración propia verificada, no se envía nada
    await enviarMensaje(numero, texto, credenciales);
  },
});
// Fase C (tiempo real, Red de Repartidores): canal global de Superadmin,
// inyectado por separado del broadcast por-negocio de arriba.
setWsBroadcastSuperadmin(broadcastSuperadmin);
setWsBroadcastSuperadminWA(broadcastSuperadmin);
// La respuesta del Mesero se guarda en el historial dentro de
// entregaDeRespuestas.js (en línea o por el despachador del outbox), y hasta
// el 3-oct-2026 nadie le avisaba al panel: la fila de Chats seguía mostrando
// el mensaje del cliente, «sin responder», hasta que llegaba otro evento.
// Mismo evento y misma clase que cualquier otro mensaje del chat.
setAvisoHistorialChat((mensaje) => {
  if (typeof mensaje?.negocio_id === 'string') broadcastNegocio(mensaje.negocio_id, { tipo: 'nuevo_mensaje', mensaje });
});

// Inyectar los broadcasts de impresión en printRouter -- una sola vez al
// arrancar, nunca por pedido. printRouter decide legacy vs. autenticado;
// aquí solo se le da acceso a los dos canales WebSocket reales.
setBroadcastsImpresion({ legacy: broadcastPrintAgentLegacy, autenticado: broadcastPrintAgentNegocio });

// Entregar un trabajo al Edge conectado exige el WebSocket, que solo existe
// aquí. Se inyecta con el mismo patrón que los broadcasts de arriba, para que
// orderManager pueda decidir si Edge se hace cargo de un pedido sin tener que
// importar server.js -- eso sería un ciclo.
setEntregaEdge(entregarTrabajos);
// ¿Tiene ese equipo su Edge conectado AHORA? El reparto lo usa para no mandar
// papel a una PC apagada (ver impresionService, disponibilidad). Mismo
// predicado que la entrega: socket abierto, autenticado y de esa terminal.
setConexionTerminal((terminalId) => socketDeTerminal(terminalId) !== null);
// Y el aviso de "comanda sin papel": cuando un negocio con impresoras activas
// recibe un pedido pagado que no produce ni un trabajo, el panel se entera por
// el mismo canal por el que le llegan los pedidos.
setAvisoImpresionEdge(broadcastNegocio);

// Tiempo máximo para que una conexión /ws/print-agent envíe su mensaje de
// autenticación antes de cerrarse. Valor razonable, no configurable
// todavía (no se pidió que lo fuera).
const TIMEOUT_AUTH_PRINT_AGENT_MS = 5000;
const TAMANO_MAXIMO_MENSAJE_AUTH = 4096; // bytes -- protección contra payload excesivo

// wss recibe SOLO las clases de conexión que fija el upgrade (lista cerrada):
//   - 'panel'  → autenticada en autenticarUpgradePanel() (/ws/panel), carga
//     inicial aislada por negocio vía obtenerPedidos(ws.negocioId).
//   - 'superadmin' → autenticada en autenticarUpgradeSuperadmin() (/ws/superadmin).
//   - 'print-agent-pendiente' → conexión de /ws/print-agent, upgrade ya
//     completado pero SIN autenticar todavía. No se le entrega nada --
//     ni pedidos, ni trabajos, ni snapshot -- hasta que su primer mensaje
//     ({tipo:'autenticar_terminal', terminalId, token}) valide contra
//     terminales→sucursales→negocios, o hasta que expire
//     TIMEOUT_AUTH_PRINT_AGENT_MS, lo que ocurra primero. Sin excepción:
//     todo envío filtra por una clase autenticada (ya no existe el
//     broadcast() global que llegaba también aquí).
//     Al autenticar con éxito pasa a ws.tipo='print-agent',
//     ws.autenticado=true. Solo se procesa el PRIMER mensaje recibido en
//     toda la conexión -- cualquier mensaje adicional (incluido un segundo
//     intento de autenticación) se rechaza cerrando el socket, para impedir
//     reautenticarse como otra terminal en la misma conexión.
// La clase 'legacy' (raíz "/", print-agent sin identidad) se retiró el
// 27-sep-2026 junto con su entrega de comandas pendientes.
wss.on('connection', (ws) => {
  // Antes que nada, en TODA conexión: un frame inválido o mayor que
  // MAX_PAYLOAD_WS hace que ws emita 'error' en el socket, y un 'error' sin
  // escucha termina el proceso entero. El panel y Superadmin no tenían ninguna.
  // ws ya cerró la conexión (1009, 1007, ...): aquí solo se deja constancia.
  ws.on('error', (e) => {
    console.warn(`[WS] conexión cerrada por un frame inválido tipo=${ws.tipo ?? '-'} codigo=${e?.code ?? '-'}`);
  });

  // Toda conexión legítima llega con el contexto que fijó su upgrade. Sin él no
  // hay identidad posible: se cierra (antes caía por omisión en el legado).
  if (!ws.contextoWS) {
    try { ws.close(1008, 'sin contexto'); } catch { ws.terminate(); }
    return;
  }
  const ctx = ws.contextoWS;
  ws.tipo       = ctx.tipo;
  ws.usuarioId  = ctx.usuarioId;
  ws.negocioId  = ctx.negocioId;
  ws.rol        = ctx.rol;
  ws.permisos   = ctx.permisos || null;
  ws.sucursalId = ctx.sucursalId;
  ws.terminalId = ctx.terminalId;
  ws.autenticado = ctx.autenticado ?? null; // null = no aplica (panel/superadmin), false/true = print-agent

  if (ws.tipo === 'panel') {
    const vigenciaTimer = setInterval(() => enviarConSesionVigente(ws), 30_000);
    vigenciaTimer.unref();
    ws.once('close', () => clearInterval(vigenciaTimer));
    console.log(`[WS] Panel autenticado conectado — negocio=${ws.negocioId} usuario=${ws.usuarioId} rol=${ws.rol}`);
    // Volcado inicial: el panel recibe lo activo del día operativo como
    // `nuevo_pedido`. Sin
    // identidad, cada reconexion era un lote de eventos "nuevos" -- y lo unico
    // que evitaba el sonido y la impresion era una bandera temporal del
    // navegador. Con la clave determinista, lo que ese panel ya proceso no
    // vuelve a producir efecto por reconectarse.
    // Un checkout de la tienda en línea sin pagar NO es una orden del
    // restaurante: no se vuelca al tablero. Cuando el pago se confirme,
    // confirmarPedidoPendientePago lo emite como nuevo_pedido normal. Los
    // pendiente_pago de OTROS canales (anticipo de WhatsApp) conservan su
    // comportamiento histórico.
    ws.on('close', () => console.log('[WS] Panel autenticado desconectado'));
    (async () => {
      const tz = await zonaHorariaNegocio(ws.negocioId);
      const hoy = fechaOperativaHoy(tz);
      const pedidosNegocio = obtenerPedidos(ws.negocioId).filter(p => {
        if (p.estado === 'entregado' || p.estado === 'cancelado') return false;
        if (p.canal === 'tienda_online' && p.estado === 'pendiente_pago') return false;
        // El panel operativo no resucita pedidos de días anteriores al
        // recargar, aunque sigan pendientes en DB. Un programado cuenta por
        // el día PARA EL QUE se programó (XAB-1401, 9-oct): ver
        // orders/diaOperativoDelPedido.js.
        return esDelDiaOperativo(p, hoy, instante => fechaOperativaDe(instante, tz));
      });
      if (ws.readyState !== 1) return; // 1 = OPEN
      for (const pedido of pedidosNegocio) {
        await enviarConSesionVigente(ws, JSON.stringify(conIdentidadDePedido(
          { tipo: 'nuevo_pedido', pedido, replay: true }, pedido)));
      }
    })().catch(e => console.error('[WS] Error preparando replay del panel:', e.message));
    return;
  }

  // ✅ NUEVO (Fase C, Red de Repartidores) — sin volcado inicial: el cliente
  // (panel/superadmin.html) hace su propio fetch HTTP al conectar/reconectar
  // (mismos endpoints ya existentes de roster/servicios), el WS solo avisa
  // "algo cambió, vuelve a pedir" -- así el canal en tiempo real nunca es
  // la única fuente de verdad y la operación completa sigue funcionando
  // por HTTP si este WS falla o tarda en reconectar.
  if (ws.tipo === 'superadmin') {
    const vigenciaTimer = setInterval(() => enviarConSesionVigente(ws), 30_000);
    vigenciaTimer.unref();
    ws.once('close', () => clearInterval(vigenciaTimer));
    console.log(`[WS] Superadmin conectado — usuario=${ws.usuarioId}`);
    ws.on('close', () => console.log('[WS] Superadmin desconectado'));
    return;
  }

  if (ws.tipo === 'print-agent-pendiente') {
    // Sin volcado inicial de ningún tipo -- ni ahora ni tras autenticar
    // (ver Fase 9 del reporte de esta tarea): el agente nuevo solo
    // recibirá trabajos explícitos en una fase posterior, nunca un
    // snapshot al conectar. Esto es justo lo que eliminó la reimpresión
    // masiva por reconexión que sufría el agente legado (retirado el
    // 27-sep-2026).
    let procesado = false;

    const limpiarTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };

    let timer = setTimeout(() => {
      if (!ws.autenticado) {
        console.log('[PrintAgent] Conexión cerrada por timeout de autenticación (sin secretos en el log)');
        try { ws.close(1008, 'Timeout de autenticación'); } catch { ws.terminate(); }
      }
    }, TIMEOUT_AUTH_PRINT_AGENT_MS);

    const rechazar = (motivoLog) => {
      console.log(`[PrintAgent] Autenticación fallida (${motivoLog}) — sin revelar el motivo al cliente`);
      try { ws.send(JSON.stringify({ tipo: 'error', mensaje: 'Autenticación fallida' })); } catch {}
      limpiarTimer();
      try { ws.close(); } catch { ws.terminate(); }
    };

    const procesarMensajePrintAgent = async (raw) => {
      // Después de autenticar, la conexión SÍ acepta mensajes: son los ACK
      // de impresión y los latidos de Xabor Edge. Lo que sigue prohibido es
      // volver a autenticarse como otra terminal en la misma conexión -- la
      // identidad se fija una vez y no se cambia.
      if (procesado && ws.autenticado) {
        return manejarMensajeDeEdge(ws, raw);
      }
      if (procesado) {
        // Un segundo mensaje sin haber autenticado: nada legítimo hace eso.
        return rechazar('mensaje adicional tras el primero');
      }
      procesado = true;

      if (!raw || raw.length > TAMANO_MAXIMO_MENSAJE_AUTH) return rechazar('payload excesivo o vacío');

      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return rechazar('JSON inválido'); }

      if (!esObjetoJSON(msg)) return rechazar('el mensaje no es un objeto JSON');
      if (msg.tipo !== 'autenticar_terminal') return rechazar('tipo de mensaje incorrecto');

      const { terminalId, token } = msg;
      if (typeof terminalId !== 'string' || !terminalId.trim() || terminalId.length > 100) return rechazar('terminalId inválido');
      if (typeof token !== 'string' || !token.trim() || token.length > 512) return rechazar('token inválido');
      const terminalIdNorm = terminalId.trim();

      const fila = await obtenerTerminalParaAutenticacion(terminalIdNorm);
      if (!fila) return rechazar('terminal inexistente');
      if (!fila.token_hash) return rechazar('sin credencial emitida');
      if (!fila.terminal_activo) return rechazar('terminal inactiva');
      if (!fila.sucursal_activo) return rechazar('sucursal inactiva');
      if (!fila.negocio_activo) return rechazar('negocio inactivo');

      // Comparación en tiempo constante -- mismo patrón que session.js
      // para verificar firmas. token nunca se loguea, nunca se guarda,
      // nunca se envía de regreso, nunca se almacena en ws.
      const hashRecibido    = Buffer.from(createHash('sha256').update(token).digest('hex'), 'hex');
      const hashAlmacenado  = Buffer.from(fila.token_hash, 'hex');
      if (hashRecibido.length !== hashAlmacenado.length || !timingSafeEqual(hashRecibido, hashAlmacenado)) {
        return rechazar('token incorrecto');
      }

      // Éxito -- limpiar timer inmediatamente.
      limpiarTimer();

      // UNA conexión viva por terminal. Si ya había otra con esta misma
      // identidad, se cierra: dos procesos Edge con la misma credencial
      // recibirían los mismos trabajos y sacarían CADA COMANDA POR
      // DUPLICADO. Pasa de verdad -- alguien deja el agente viejo abierto,
      // o el servicio de Windows arranca dos veces -- y el restaurante lo
      // descubre con dos papeles idénticos en cocina.
      //
      // Gana la conexión nueva: si el proceso anterior se colgó, su socket
      // puede seguir "abierto" para el servidor durante minutos, y nadie
      // debería quedarse sin imprimir por eso.
      let desplazadas = 0;
      wss.clients.forEach(otro => {
        if (otro === ws) return;
        if (otro.tipo !== 'print-agent' || !otro.autenticado) return;
        if (otro.terminalId !== fila.terminal_id) return;
        desplazadas++;
        try { otro.send(JSON.stringify({ tipo: 'desplazada', mensaje: 'Otra conexión tomó esta terminal' })); } catch {}
        // 4001 es el código acordado con el Edge: significa "otro proceso
        // tomó tu identidad, NO reconectes". Sin él, el desplazado vuelve a
        // conectar, desplaza al nuevo, y los dos se turnan la conexión
        // recibiendo trabajos por separado -- cada uno con su cola local, y
        // la comanda acaba saliendo dos veces igual.
        try { otro.close(4001, 'Reemplazada por una conexión nueva'); } catch { otro.terminate(); }
      });
      if (desplazadas) {
        console.warn(`[PrintAgent] terminal=${fila.terminal_id} tenía ${desplazadas} conexión(es) previa(s): se cierran para no imprimir por duplicado`);
      }

      ws.tipo        = 'print-agent';
      ws.autenticado = true;
      ws.terminalId  = fila.terminal_id;
      ws.sucursalId  = fila.sucursal_id;
      ws.negocioId   = fila.negocio_id;
      // La versión del Edge (desde la 1.2.0): decide si se le ofrece una
      // actualización. Los anteriores no la mandan y no se les ofrece nada.
      ws.versionEdge = versionDeEdge(msg.version);

      // Una conexión nueva suele ser un reinicio del equipo: el listado de
      // impresoras cacheado y cualquier solicitud dirigida al socket anterior
      // dejan de describir la realidad.
      invalidarCacheImpresoras(fila.terminal_id);

      ws.send(JSON.stringify({
        tipo: 'terminal_autenticada',
        terminalId: fila.terminal_id,
        negocioId: fila.negocio_id,
        sucursalId: fila.sucursal_id,
      }));

      // Fire-and-forget a propósito: un fallo de telemetría nunca debe
      // invalidar una autenticación ya correcta (ver Fase 7 del reporte).
      marcarUltimaConexionTerminal(fila.terminal_id);

      console.log(`[PrintAgent] Terminal autenticada — terminal=${fila.terminal_id} negocio=${fila.negocio_id} sucursal=${fila.sucursal_id} version=${ws.versionEdge ?? '-'}`);

      // Si hay una versión firmada más nueva, se le avisa. Nunca lanza.
      ofrecerActualizacion(ws);

      // Antes de entregar nada: ¿este Edge conserva su memoria local? Si
      // vuelve con otra instalación, su cola se borró y lo que quedó como
      // 'entregado' pudo haber salido en papel. Esos trabajos pasan a
      // 'incierto' y NO se reenvían -- reenviarlos sacaría comandas
      // repetidas en cocina.
      registrarInstalacion(fila.terminal_id, msg.instalacionId)
        .then((r) => {
          if (r.amnesia) {
            console.warn(`[Edge] terminal=${fila.terminal_id} volvió con la cola local borrada: ${r.trabajosMarcados} trabajo(s) sin confirmar pasan a incierto y NO se reenvían`);
          }
          return entregarTrabajosPendientes(ws);
        })
        .catch((e) =>
          console.error(`[PrintAgent] No se pudieron entregar los pendientes a terminal=${fila.terminal_id}: ${e.message}`));
    };

    // Procesar un mensaje es asíncrono (base de datos, ACK, entregas). Una
    // excepción que escapara sería una promesa rechazada SIN manejador, y Node
    // termina el proceso: no hay unhandledRejection global. Se recoge aquí y
    // la conexión se resuelve sola. La que no se ha autenticado se cierra
    // (1011, el Edge reintenta con espera). La autenticada sigue abierta:
    // cerrarla haría reconectar al Edge y toparse otra vez con lo mismo.
    ws.on('message', (raw) => {
      procesarMensajePrintAgent(raw).catch((e) => {
        console.error(`[PrintAgent] error inesperado procesando un mensaje (terminal=${ws.terminalId ?? 'sin autenticar'}): ${e?.message ?? e}`);
        if (!ws.autenticado) { try { ws.close(1011, 'Error interno'); } catch { ws.terminate(); } }
      });
    });

    ws.on('close', () => {
      limpiarTimer();
      if (ws.autenticado) invalidarCacheImpresoras(ws.terminalId);
      console.log(`[PrintAgent] Conexión ${ws.autenticado ? 'autenticada' : 'pendiente'} desconectada`);
    });
    ws.on('error', () => { limpiarTimer(); });
    return;
  }

  // Ninguna otra clase existe: se cierra sin entregar nada.
  console.error(`[WS] Conexión con tipo desconocido cerrada tipo=${ws.tipo}`);
  try { ws.close(1008, 'tipo desconocido'); } catch { ws.terminate(); }
});

// ─── Middlewares ─────────────────────────────────────────────────────────────
// Límite elevado porque /api/imagenes/enviar y /api/documentos/enviar
// reciben el archivo como base64 dentro del body JSON (sin multipart) --
// el default de Express (100kb) rechazaba cualquier foto o PDF real
// antes de que la validación propia de tamaño (MEDIA_MAX_IMAGE_MB /
// PDF_TAMANO_MAXIMO_MB) tuviera oportunidad de correr.
// `verify` conserva los BYTES CRUDOS del body, pero solo para los webhooks de
// Meta y de Rappi: sus firmas (X-Hub-Signature-256, Rappi-Signature) se
// calculan sobre exactamente lo que enviaron -- un JSON.stringify(req.body)
// re-serializado produce una firma distinta y rompería la validación. Ningún
// otro endpoint recibe req.rawBody: no se retiene memoria extra fuera de ellos.
// Autofactura nativa: superficie pública /f/<token>, /api/autofactura/<token>
// y /api/autofactura/<token>/validar (sin sesión; el token es la única
// autorización). Se monta ANTES del express.json global para que el POST
// público use su propio parser con límite real de 8 KB (ver autofacturaRutas.js).
registrarRutasAutofactura(app);
// Parser acotado propio y firma antes de descifrar; apagado sin configuración.
registrarEndpointFlow(app,{db:pool});
// Avisos de Facturapi sobre recibos: la firma va sobre los bytes crudos.
registrarWebhookFacturapi(app);

// Los formularios públicos no necesitan el límite general de 20 MB.
// Parsear un body mayor ANTES del rate limit sería una vía de abuso.
app.use('/api/publico/registro-basico', express.json({ limit: '12kb' }));
app.use('/webhook/xabor-saas-mp', express.json({ limit: '8kb' }));
app.use('/api/tickets-venta', express.json({ limit: '4kb' }));
// Servicio web de Apple Wallet: el iPhone manda un token o unas líneas de log.
app.use('/api/wallet-apple', express.json({ limit: '16kb' }));

app.use(express.json({
  limit: '20mb',
  verify: (req, _res, buf) => {
    if (req.originalUrl && (req.originalUrl.startsWith('/webhook/whatsapp') || req.originalUrl.startsWith('/webhook/rappi'))) req.rawBody = buf;
  },
}));
app.use(express.urlencoded({ extended: true })); // Twilio envía form-urlencoded

// Cambio de sucursal: una pestaña del panel que se cargó con una sucursal no
// escribe en otra si la sesión se cambió en otra pestaña del mismo navegador
// (409 SUCURSAL_CAMBIADA y el panel se recarga). Va antes de TODAS las rutas
// del panel; solo puede rechazar. Ver services/cambioSucursal.js.
app.use(crearCandadoSucursal({ leerToken: leerCookieSesion, verificarToken: verificarTokenSesion }));

// Archivos estáticos: panel y recursos públicos. (/audio servía los audios de
// ElevenLabs del canal de voz, retirado el 27-sep-2026.)
app.use(express.static(join(__dirname, '../panel'), { index: false }));
app.use('/public', express.static(join(__dirname, '../public')));

// Alta autónoma de negocios de alimentos. Apagada salvo bandera explícita;
// NO utiliza el alta del Superadmin ni sus privilegios.
registrarRutasRegistroBasico(app);
registrarRutasSuscripcionBasicoMp(app, { requireSesionNegocio });
app.get('/api/superadmin/basico/alertas',requireSuperadmin,async(_req,res)=>{
  const {rows}=await pool.query('SELECT clave,negocio_id,tipo,ocurrencias,primera_at,ultima_at FROM alertas_facturacion_basico WHERE resuelta_at IS NULL ORDER BY ultima_at DESC LIMIT 100');
  res.set('Cache-Control','no-store').json(rows);
});

// ─── Xabor Finanzas (módulo SAT — independiente) ────────────────────────────
// Descarga de CFDI recibidos del SAT: por negocio, con la sesión de admin.
app.use('/api/finanzas', requireAdminSeguro, requireModulo('facturacion'), finanzasRouter);

// ─── Credenciales e.firma SAT ────────────────────────────────────────────────
// GET: devuelve info pública del cert (sin llave) para mostrar en panel
app.get('/api/admin/sat/credenciales/info', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const info = await obtenerInfoCertSAT(req.negocioId);
    res.json({ ok: true, info }); // info es null si no hay credenciales
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST: recibe cert (.cer) y llave (.key) como base64 + contraseña
// Verifica que coincidan, descifra la llave y guarda en DB cifrada
app.post('/api/admin/sat/credenciales', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  const { certBase64Raw, keyBase64Raw, password } = req.body;
  if (!certBase64Raw || !keyBase64Raw || !password) {
    return res.status(400).json({ error: 'Se requieren certBase64Raw, keyBase64Raw y password' });
  }
  try {
    const forge = (await import('node-forge')).default;
    const crypto = (await import('crypto')).default;

    // ── 1. Parsear certificado ──────────────────────────────────────────────
    const certDer = Buffer.from(certBase64Raw, 'base64');
    // normalizarDer inline (el archivo puede ser DER o PEM)
    let certDerFinal = certDer;
    if (certDer.slice(0, 30).toString('utf8').trim().startsWith('-----BEGIN')) {
      const pemStr = certDer.toString('utf8');
      const b64 = pemStr.replace(/-----BEGIN[^-]+-----/g, '').replace(/-----END[^-]+-----/g, '').replace(/\s+/g, '');
      certDerFinal = Buffer.from(b64, 'base64');
    }
    const cerB64 = certDerFinal.toString('base64');
    const certPem = `-----BEGIN CERTIFICATE-----\n${cerB64.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----`;
    const certObj = new crypto.X509Certificate(certPem);
    const expiration = new Date(certObj.validTo);
    if (expiration < new Date()) {
      return res.status(422).json({ error: `El certificado está vencido (venció el ${expiration.toISOString()})` });
    }

    // ── 2. Descifrar llave privada ──────────────────────────────────────────
    const keyDer = Buffer.from(keyBase64Raw, 'base64');
    let keyDerFinal = keyDer;
    if (keyDer.slice(0, 30).toString('utf8').trim().startsWith('-----BEGIN')) {
      const pemStr = keyDer.toString('utf8');
      const b64 = pemStr.replace(/-----BEGIN[^-]+-----/g, '').replace(/-----END[^-]+-----/g, '').replace(/\s+/g, '');
      keyDerFinal = Buffer.from(b64, 'base64');
    }
    const asn1 = forge.asn1.fromDer(keyDerFinal.toString('binary'));
    const pkInfo = forge.pki.decryptPrivateKeyInfo(asn1, password);
    if (!pkInfo) return res.status(422).json({ error: 'Contraseña incorrecta o llave corrupta' });
    const privateKey = forge.pki.privateKeyFromAsn1(pkInfo);
    const privateKeyPem = forge.pki.privateKeyToPem(privateKey);

    // ── 3. Verificar que cert y llave coinciden ──────────────────────────────
    const testData = Buffer.from('xabor-efirma-check');
    const privKeyObj = crypto.createPrivateKey(privateKeyPem);
    const sig = crypto.sign('sha256', testData, privKeyObj);
    if (!crypto.verify('sha256', testData, certObj.publicKey, sig)) {
      return res.status(422).json({ error: 'La llave privada NO corresponde al certificado. Asegúrate de subir el par correcto.' });
    }

    // ── 4. Extraer metadatos del cert ──────────────────────────────────────
    const serial = BigInt('0x' + certObj.serialNumber).toString(10);
    const subject = certObj.subject;
    // Extraer RFC del subject (OID 2.5.4.45 o campo UniqueIdentifier / OU)
    const rfcMatch = subject.match(/(?:UniqueIdentifier|UID|OID\.2\.5\.4\.45)=([A-Z]{3,4}\d{6}[A-Z0-9]{3})/i)
      || subject.match(/([A-Z]{3,4}\d{6}[A-Z0-9]{3})/);
    const rfcCert = rfcMatch ? rfcMatch[1].toUpperCase() : null;

    const certInfo = {
      serial,
      rfc: rfcCert,
      validFrom: certObj.validFrom,
      validTo: certObj.validTo,
      subject: certObj.subject,
    };

    // ── 5. Guardar en DB (llave cifrada) ────────────────────────────────────
    await guardarCredencialesSAT(req.negocioId, { certBase64: cerB64, privateKeyPem, certInfo });

    // ── 6. Invalidar caché en memoria ──────────────────────────────────────
    invalidarCacheCredenciales(req.negocioId);

    res.json({ ok: true, info: certInfo });
  } catch (e) {
    console.error('[SAT] Error guardando credenciales:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// DELETE: eliminar credenciales SAT guardadas en DB
app.delete('/api/admin/sat/credenciales', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    await eliminarCredencialesSAT(req.negocioId);
    invalidarCacheCredenciales(req.negocioId);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── Rutas de webhooks (canales) ────────────────────────────────────────────
app.use('/webhook/whatsapp', whatsappRouter);
app.use('/webhook/rappi', rappiRouter);

// Clip — notificación de pago completado
// negocioId (Incidente P0): webhook sin sesión, se deriva buscando el
// pedido por folio (obtenerPedidoPorId) -- si no se puede resolver, se
// omite el broadcast en vez de mandarlo global (fail closed, nunca se
// inventa negocio).
// ─── Webhook multiproveedor de pagos ────────────────────────────────────────
// El token de la URL es lo único que identifica de quién es este aviso; el
// cuerpo no decide negocio, folio, monto ni estado. Toda la disciplina vive en
// webhookPagos.js -- aquí sólo se transporta.
app.post('/webhook/pagos/:proveedor/:routingToken', async (req, res) => {
  try {
    const { http, resultado } = await procesarWebhookPago({
      proveedor: String(req.params.proveedor || ''),
      routingToken: String(req.params.routingToken || ''),
      req,
    });
    // Nunca se devuelve detalle interno al emisor del webhook: sólo el código.
    res.sendStatus(http);
    if (resultado?.razon && resultado.razon !== 'confirmado') {
      console.warn(`[WebhookPagos] ${req.params.proveedor}: ${resultado.razon}`);
    } else if (resultado?.razon === 'confirmado') {
      console.log(`[WebhookPagos] ✅ pago confirmado folio=${resultado.folio} payment=${resultado.paymentId}`);
    }
  } catch (e) {
    console.error('[WebhookPagos] Error inesperado:', e.message);
    res.sendStatus(500);
  }
});

// ── Normalizador de body EXCLUSIVO de /webhook/clip ─────────────────────────
// Causa raíz XAB-0171: express.json() global solo parsea Content-Type
// `application/json` EXACTO; el webhook real de Clip llega con otro tipo, el
// stream queda sin leer, req.body queda undefined y el handler descartaba
// TODOS los avisos -- el asiento quedaba siempre en manos del reconciliador
// de 5 minutos. El express.raw de la ruta (límite chico) lee el stream solo
// cuando el parser global no lo hizo (body-parser marca req._body), y aquí
// se interpreta ÚNICAMENTE la forma: JSON válido → objeto; cualquier otra
// cosa → objeto vacío y el handler lo ignora fail-closed como siempre. La
// autoridad del pago no cambia: sigue siendo la reconsulta autenticada.
function normalizarBodyWebhookClip(req, _res, next) {
  const crudo = req.body;
  let cuerpo = crudo;
  const texto = Buffer.isBuffer(crudo) ? crudo.toString('utf8')
    : (typeof crudo === 'string' ? crudo : null);
  if (texto !== null) {
    cuerpo = null;
    if (texto.trim()) {
      try {
        const j = JSON.parse(texto);
        if (j && typeof j === 'object' && !Array.isArray(j)) cuerpo = j;
      } catch { /* body no-JSON → fail closed abajo */ }
    }
  }
  if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) cuerpo = {};
  // Diagnóstico SEGURO cuando no hay nada interpretable: solo la FORMA del
  // body (tipo, llaves) -- jamás valores, tokens, headers de auth ni PII.
  if (['resource', 'resource_status', 'me_reference_id', 'payment_request_id']
      .every(k => cuerpo[k] === undefined)) {
    const llaves = Buffer.isBuffer(crudo) ? '"(buffer no-JSON)"'
      : (crudo && typeof crudo === 'object' && !Buffer.isBuffer(crudo))
        ? JSON.stringify(Object.keys(crudo).slice(0, 15)) : '[]';
    console.warn(`[Clip] Webhook sin campos interpretables — content-type: ${req.headers['content-type'] || '(ausente)'}, typeof body: ${typeof crudo}, esArray: ${Array.isArray(crudo)}, llaves: ${llaves}`);
  }
  req.body = cuerpo;
  next();
}

// Límite de frecuencia del webhook de Clip (Fase 1, bloque 1.3). Clip no
// firma sus avisos; cada uno despierta una reconsulta autenticada a Clip con
// la llave del negocio. Sin límite, cualquiera podía poner a Xabor a pegarle
// a la API de Clip sin parar. Va antes de leer el cuerpo. Un aviso rechazado
// no se pierde: el job de cada 5 minutos reconcilia los pagos pendientes.
const LIMITE_WEBHOOK_CLIP = (() => {
  const n = parseInt(process.env.XABOR_CLIP_WEBHOOK_LIMITE, 10);
  return Number.isFinite(n) && n > 0 ? n : 60;
})();
app.post('/webhook/clip', rateLimitMiddleware(req => `clip-webhook:${req.ip}`, LIMITE_WEBHOOK_CLIP, 60 * 1000),
  express.raw({ type: () => true, limit: '100kb' }), normalizarBodyWebhookClip, async (req, res) => {
  // EL ACK NO ES LO PRIMERO.
  //
  // Antes se respondía 200 al entrar y todo lo demás ocurría después. Eso deja
  // una ventana real: Clip recibe éxito, el proceso muere, y el
  // `payment_request_id` -- que para una creación ambigua es lo ÚNICO que ata
  // el dinero con la fila -- nunca llegó a la base.
  //
  // Y no se puede confiar en un reintento: la documentación pública de Clip no
  // describe ninguna política de reintentos ante non-2xx, ni número de
  // intentos, ni backoff. No se inventa la que no está escrita. Por eso el
  // orden es: durabilizar primero, acusar recibo después. Si la persistencia
  // falla, se responde non-2xx -- que Clip reintente o no, lo que no se hace es
  // mentir diciendo que el evento quedó capturado.
  let acusado = false;
  const acusar = (codigo = 200) => { if (!acusado) { acusado = true; res.sendStatus(codigo); } };

  try {
    const evento = req.body;
    // Clip Checkout Webhook: resource_status + me_reference_id
    const status = evento?.resource_status;
    const ref    = evento?.me_reference_id;
    console.log(`[Clip] Webhook recibido — pedido: ${ref}, status: ${status}, resource: ${evento?.resource}`);

    // ── ESQUEMA REAL DE CLIP (checkout-api) ────────────────────────────────
    //
    // El webhook que Clip envía de verdad -- confirmado en producción y por su
    // documentación -- es:
    //     { id: "<payment_request_id>", origin: "checkout-api",
    //       event_type: "INSERT" | "UPDATE" }
    //
    // Tres cosas que NO se hacen aquí, a propósito:
    //   · `event_type` NO es autoridad de pago: INSERT/UPDATE solo dicen que
    //     algo cambió, jamás que se cobró. No se traduce a "COMPLETED".
    //   · `id` es el payment_request_id (pagos.referencia_externa), NO
    //     pagos.id (ese es el external_reference que viaja HACIA Clip).
    //     Confundirlos resolvería la fila equivocada.
    //   · el payload no asienta nada: solo DESPIERTA la misma reconsulta
    //     autenticada de siempre (verificarYAsentarClip), que es quien decide
    //     con el estado real del checkout. Fail-closed intacto.
    //
    // Un `event_type` desconocido/futuro también dispara la reconsulta
    // (origin + id válidos bastan): preguntarle a Clip nunca es peligroso;
    // creerle al aviso, sí. Un `origin` distinto NO se interpreta.
    const idWebhook = typeof evento?.id === 'string' ? evento.id.trim() : '';
    const origenWebhook = typeof evento?.origin === 'string' ? evento.origin.trim() : '';
    const esquemaCheckoutApi = Boolean(idWebhook) && Boolean(origenWebhook)
      && evento?.resource === undefined && evento?.me_reference_id === undefined;
    if (esquemaCheckoutApi) {
      const tipoEvento = typeof evento?.event_type === 'string' ? evento.event_type.trim() : '';
      if (origenWebhook !== 'checkout-api') {
        console.warn(`[Clip] Webhook de origen no soportado: origin=${origenWebhook} event_type=${tipoEvento || '(vacio)'} — ignorado (fail closed)`);
        acusar();
        return;
      }
      const pagoCk = await obtenerPagoClipPorCheckoutId(idWebhook);
      if (!pagoCk) {
        console.warn(`[Clip] Webhook checkout-api sin fila de pago para el checkout indicado (event_type=${tipoEvento || '(vacio)'}) — se ignora (fail closed)`);
        acusar();
        return;
      }
      // Evento capturado y resoluble: recién ahora se acusa recibo.
      acusar();
      const rCk = await verificarYAsentarClip({ pago: pagoCk, checkoutId: idWebhook });
      if (!rCk.ok) {
        // Lo normal en un INSERT (el checkout acaba de nacer y no hay dinero):
        // no es un error, es el fail-closed haciendo su trabajo.
        console.log(`[Clip] Webhook checkout-api ${tipoEvento || '(sin tipo)'} no asentó ${pagoCk.id}: ${rCk.razon}`);
        if (rCk.razon === 'transicion_doble_cobro') {
          broadcastNegocio(pagoCk.negocio_id, {
            tipo: 'pago_anomalia', anomalia: 'doble_cobro_real',
            pedidoId: pagoCk.pedido_folio, pagos: rCk.transicion?.pagosImplicados,
          });
        }
        return;
      }
      await derivarPedidoPorPagoAsentado({
        pagoId: pagoCk.id, negocioId: pagoCk.negocio_id, folio: pagoCk.pedido_folio });
      broadcastNegocio(pagoCk.negocio_id, { tipo: 'pago_confirmado', pedidoId: pagoCk.pedido_folio, proveedor: 'clip' });
      autoemitirReciboSilencioso(pagoCk.negocio_id, pagoCk.pedido_folio, 'webhook_clip').catch(() => {});
      console.log(`[Clip] ✅ Pago ${rCk.transicion.resultado} para pedido ${pagoCk.pedido_folio} (webhook checkout-api ${tipoEvento || 'sin tipo'})`);
      return;
    }

    // Dos generaciones de external_reference moderno (mas el legacy por folio
    // del final):
    //   · UUID de 36 chars = pagos.id (contrato actual: el limite oficial de
    //     Clip para metadata.external_reference es 36 caracteres).
    //   · "negocioId:folio:versionHash[:proveedor:rand]" = referencia interna
    //     historica; se conserva porque existen checkouts vivos creados asi.
    // Un UUID que no resuelve fila NO cae al camino legacy por folio: un UUID
    // jamas es un folio -- fail closed.
    const refTexto = String(ref || '');
    const esUuidRef = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(refTexto);

    // CLIP expires_at: el webhook oficial de expiracion (resource=CHECKOUT,
    // resource_status=EXPIRED -- documentado en
    // https://developer.clip.mx/reference/checkout-webhook). El aviso NO
    // decide nada por si solo (Clip no firma webhooks): se resuelve la fila
    // por la referencia interna y procesarExpiracionProveedorClip RECONSULTA
    // el checkout con las credenciales del negocio -- solo un
    // CHECKOUT_EXPIRED real, con la referencia correcta, produce la
    // transicion comun de vencimiento (vencerEsperaDePago: idempotente y
    // money-aware). Un EXPIRED repetido devuelve `ya_no_vencible` y no toca
    // nada; un EXPIRED falso sobre un checkout vivo tampoco.
    if (status === 'EXPIRED' && evento?.resource === 'CHECKOUT') {
      let pagoExp = null;
      if (esUuidRef) {
        pagoExp = await obtenerPagoClipPorId(refTexto);
      } else {
        const partesExp = refTexto.split(':');
        if (partesExp.length >= 3) {
          const [negocioIdExp] = partesExp;
          pagoExp = await obtenerPagoPorReferenciaInterna(negocioIdExp, refTexto);
        }
      }
      if (pagoExp) {
        const checkoutExp = pagoExp.referencia_externa
          || String(evento?.payment_request_id || '').trim() || null;
        if (checkoutExp) {
          acusar();
          const rExp = await procesarExpiracionProveedorClip({ pago: pagoExp, checkoutId: checkoutExp });
          console.log(`[Clip] Webhook EXPIRED para ${pagoExp.pedido_folio}: ${rExp.razon}`);
          return;
        }
      }
      acusar();
      return;
    }

    if (status !== 'COMPLETED' || evento?.resource !== 'CHECKOUT') { acusar(); return; }

    // Fase 12 (arquitectura de pagos multiempresa): Clip no firma sus
    // webhooks en su API pública -- nunca se confía en el payload por sí
    // solo. me_reference_id trae "negocioId:folio:versionHash" cuando el
    // enlace se creó vía pagosService.crearEnlacePago(); se resuelve
    // negocioId de ESE valor (nunca adivinado), se recupera el pago real
    // en `pagos` por (negocioId, referencia_interna), y se re-consulta el
    // estado REAL en Clip con las credenciales de ESE negocio antes de
    // marcar pagado -- el webhook por sí solo nunca es suficiente.
    const partes = refTexto.split(':');
    // >= 3: la referencia interna incorpora ahora el proveedor como cuarta
    // parte (P1, cambio de proveedor principal). Las posiciones 0 y 1 -- negocio
    // y folio -- no se movieron, así que las referencias antiguas de tres
    // partes se siguen resolviendo igual. El contrato ACTUAL es un UUID de 36
    // chars = pagos.id (limite oficial de external_reference en Clip).
    if (esUuidRef || partes.length >= 3) {
      const pago = esUuidRef
        ? await obtenerPagoClipPorId(refTexto)
        : await obtenerPagoPorReferenciaInterna(partes[0], refTexto);
      if (!pago) {
        console.warn(`[Clip] Webhook: no existe pago registrado para referencia ${refTexto} — se ignora (fail closed)`);
        acusar();
        return;
      }
      // Tenant y folio salen de LA FILA (la autoridad), no de parsear la
      // referencia: en el contrato UUID no hay nada que parsear, y en el
      // historico la fila se resolvio ya acotada al negocio embebido.
      const negocioIdWebhook = pago.negocio_id;
      const folioWebhook = pago.pedido_folio;
      // Nota: NO se corta aquí por `pago.estado === 'pagado'`. La transición
      // financiera es idempotente y además es la única que sabe mirar a los
      // intentos hermanos: cortar antes escondería un doble cobro real.
      //
      // ¿Qué checkout se reconsulta? El de la fila si ya lo conocemos. Si la
      // creación quedó AMBIGUA -- mandamos el POST y se perdió la respuesta --
      // la fila no tiene referencia_externa, y el único lugar donde aparece ese
      // id es el `payment_request_id` del webhook (documentado). Se toma como
      // CANDIDATO, nunca como verdad: el webhook de Clip no viene firmado.
      const candidato = String(evento?.payment_request_id || '').trim() || null;
      const idAConsultar = pago.referencia_externa || candidato;
      if (!idAConsultar) {
        console.warn(`[Clip] Webhook sin checkout consultable para ${pago.id} — no se marca pagado`);
        acusar();
        return;
      }
      // Si la fila YA tiene identidad externa y el webhook nombra otra, eso no
      // es este cobro: se registra y se para. Nunca se sobrescribe.
      if (pago.referencia_externa && candidato && candidato !== pago.referencia_externa) {
        console.error(`[Clip] El webhook nombra el checkout ${candidato} pero el pago ${pago.id} es del ${pago.referencia_externa} — se ignora`);
        await marcarAnomaliaPago(pago.id, negocioIdWebhook, 'checkout_ajeno',
          'un webhook de Clip nombró un checkout distinto al de esta fila');
        acusar();
        return;
      }

      // ── PERSISTIR EL CANDIDATO ANTES DE PODER PERDERLO ──────────────────
      //
      // Este endpoint ya respondió 200. Si la reconsulta falla de forma
      // transitoria, o el proceso muere aquí mismo, este `payment_request_id`
      // sería lo único que ataba el dinero de Clip con esta fila -- y se
      // perdería: la reconciliación de Clip recorre filas CON referencia
      // externa, y esta no la tiene. Dinero real y Xabor ambiguo para siempre.
      //
      // Se guarda como CANDIDATO NO VERIFICADO, en metadata. No es identidad:
      // eso solo lo decide la reconsulta. Un candidato falso o ajeno se queda
      // ahí sin ascender nunca.
      if (candidato && !pago.referencia_externa) {
        // Punto de muerte inyectable EXACTAMENTE aquí: antes de durabilizar.
        // Sirve para demostrar que en esa ventana NO se acusó recibo.
        if (process.env.NODE_ENV !== 'production'
            && process.env.XABOR_PAGOS_FALLA_EN === 'antes_de_candidato_clip') {
          const e = new Error("Fallo inyectado en 'antes_de_candidato_clip'");
          e.inyectado = true;
          throw e;
        }
        const guardado = await registrarCandidatoCheckoutClip(pago.id, negocioIdWebhook, candidato);
        if (!guardado) {
          // rowCount 0 con la fila sin identidad significa que ya había OTRO
          // candidato distinto: dos avisos nombrando checkouts distintos para
          // la misma fila. Es anomalía, no un fallo de escritura.
          console.error(`[Clip] Candidato en conflicto para ${pago.id}: llegó ${candidato}`);
          await marcarAnomaliaPago(pago.id, negocioIdWebhook, 'candidato_en_conflicto',
            `un segundo webhook nombró el checkout ${candidato}`);
          acusar();
          return;
        }
      }

      // A partir de aquí el evento YA está durablemente capturado: el candidato
      // vive en la base y el reconciliador puede terminar el trabajo aunque
      // este proceso muera ahora mismo. Recién ahora se acusa recibo.
      acusar();

      // Verificación y asiento por el camino COMPARTIDO con el reconciliador de
      // candidatos: reconsulta con las credenciales del negocio, valida
      // referencia/monto/moneda, adopta identidad y asienta.
      const r = await verificarYAsentarClip({ pago, checkoutId: idAConsultar });
      if (!r.ok) {
        console.warn(`[Clip] No se asentó ${pago.id}: ${r.razon}`);
        // El evento ya quedó capturado; lo que falta lo recoge la reconciliación.
        if (r.razon === 'transicion_doble_cobro') {
          broadcastNegocio(negocioIdWebhook, {
            tipo: 'pago_anomalia', anomalia: 'doble_cobro_real',
            pedidoId: folioWebhook, pagos: r.transicion?.pagosImplicados,
          });
        }
        return;
      }
      const transicion = r.transicion;

      // P0 (anticipo estructurado): si el pedido nació pendiente_pago, el
      // pago re-verificado es LA autorización. Va por el MISMO descargo de
      // deuda que Mercado Pago: derivar y después saldar.
      await derivarPedidoPorPagoAsentado({
        pagoId: pago.id, negocioId: negocioIdWebhook, folio: folioWebhook });
      broadcastNegocio(negocioIdWebhook, { tipo: 'pago_confirmado', pedidoId: folioWebhook, proveedor: 'clip' });
      autoemitirReciboSilencioso(negocioIdWebhook, folioWebhook, 'webhook_clip').catch(() => {});
      console.log(`[Clip] ✅ Pago ${transicion.resultado} para pedido ${folioWebhook}, negocio ${negocioIdWebhook}${transicion.honradoTrasInvalidacion ? ' (honrado tras invalidación)' : ''}`);
      return;
    }

    // Camino legacy: enlaces creados directamente por clip-api.js sin pasar
    // por pagosService -- whatsapp-meta.js ya migró sus tres puntos de
    // generación de enlace a pagosService.crearEnlacePago, salvo pedidos
    // PROGRAMADOS aún no activados (excepción documentada ahí: todavía no
    // existen en pedidos_activos, que crearEnlacePago exige). Ese es hoy el
    // único caso real que sigue llegando por este camino: me_reference_id
    // es solo el folio, sin negocioId embebido, y se resuelve por el
    // pedido durable. El webhook NO se cree: Clip no lo firma. Se dispara la
    // misma conciliación autenticada del job, acotada al folio; ella resuelve
    // el tenant desde la fila persistida y hace GET al proveedor antes de
    // confirmar. Esto también funciona tras un reinicio y para programados,
    // que deliberadamente ya no existen en memoria ni en pedidos_activos.
    acusar();
    const confirmadosLegacy = await reconciliarLegacyClip({
      broadcast: (negocioId, evento) => {
        broadcastNegocio(negocioId, evento);
        autoemitirReciboSilencioso(negocioId, ref, 'webhook_clip_legacy').catch(() => {});
      },
      soloFolio: ref,
    });
    if (!confirmadosLegacy) {
      console.warn(`[Clip] pago legacy ${ref}: no quedó confirmado; seguirá en la conciliación durable`);
    }
  } catch (e) {
    console.error('[Clip] Error al procesar webhook:', e.message);
    // Si el fallo ocurrió ANTES de acusar recibo, el evento no quedó capturado:
    // se responde non-2xx en vez de fingir que sí. Si ya se acusó, el candidato
    // está durable y la reconciliación termina el trabajo.
    acusar(503);
  }
});

// Página de agradecimiento post-pago (redirect desde Clip)
app.get('/pago/gracias', (req, res) => {
  res.send(`<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Xabor — Pago recibido</title><style>body{font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#fafaf8;color:#333}h1{font-size:2rem;margin-bottom:.5rem}p{color:#666;font-size:1.1rem}</style></head><body><h1>Pago recibido</h1><p>Tu pago fue procesado correctamente. Puedes cerrar esta ventana.</p></body></html>`);
});

// ─── API interna ─────────────────────────────────────────────────────────────

// Auth — rutas públicas (no requieren token)
app.post('/api/auth/login', (req, res) => {
  if (!ACCESO_LEGADO) {
    return res.status(410).json({ error: MENSAJE_ACCESO_LEGADO_APAGADO, code: CODIGO_ACCESO_LEGADO_APAGADO });
  }
  const { password } = req.body;
  if (!password) return res.status(401).json({ error: 'Contraseña incorrecta' });
  if (password === ADMIN_PASSWORD) return res.json({ token: TOKEN_ADMIN, role: 'admin' });
  if (password === PANEL_PASSWORD) return res.json({ token: TOKEN_STAFF, role: 'staff' });
  return res.status(401).json({ error: 'Contraseña incorrecta' });
});

app.get('/api/auth/verify', requireAuth, (req, res) => {
  res.json({ ok: true, role: req.role });
});

// ─── Sesión multiempresa (Fase 2) ─────────────────────────────────────────
// Emisión de sesión: NO es un login por contraseña de usuario todavía (eso
// queda pendiente — ver riesgos). Por ahora, quien ya tiene el token admin
// legado puede emitir una sesión real para un usuario+negocio que ya exista
// en usuario_negocios, para poder probar y adoptar gradualmente el
// middleware requireSesionNegocio antes de construir el login final.
app.post('/api/auth/sesion', requireAdmin, async (req, res) => {
  const { usuarioId, negocioId } = req.body;
  if (!usuarioId) return res.status(400).json({ error: 'usuarioId requerido' });

  const usuario = await obtenerUsuarioPorId(usuarioId);
  if (!usuario) return res.status(404).json({ error: 'Usuario no encontrado' });

  const negocios = await obtenerNegociosDeUsuario(usuarioId);
  if (!negocios.length) return res.status(403).json({ error: 'El usuario no pertenece a ningún negocio activo' });

  const negocioElegido = negocioId
    ? negocios.find(n => n.negocio_id === negocioId)
    : negocios[0];
  if (!negocioElegido) return res.status(403).json({ error: 'El usuario no pertenece al negocio solicitado' });

  const token = crearTokenSesion({ usuarioId, negocioId: negocioElegido.negocio_id, rol: negocioElegido.rol });
  res.json({ token, negocioId: negocioElegido.negocio_id, negocioNombre: negocioElegido.nombre, rol: negocioElegido.rol });
});

// ─── Login real por correo y contraseña (Fase 3) ──────────────────────────
// Un solo endpoint cubre los dos pasos del flujo:
//  1) email + password → si el usuario pertenece a un solo negocio activo,
//     se emite la sesión de una vez (cookie httpOnly). Si pertenece a
//     varios, se devuelve la lista de negocios + un token corto de
//     preselección (preAuth) en vez de una sesión — el cliente no vuelve a
//     enviar la contraseña, solo el preAuth + el negocioId elegido.
//  2) preAuth + negocioId → completa la sesión para el negocio elegido.
// El mensaje de error para "no existe" y "contraseña incorrecta" es el
// mismo a propósito, para no revelar si un correo está registrado.
app.get('/api/auth/mesero/opciones', rateLimitMiddleware(req => `mesero-op:${req.ip}`, 60, 60 * 1000), async (req, res) => {
  const slug = String(req.query.negocio || '').trim().toLowerCase();
  if (!slug) return res.status(400).json({ error: 'Falta el negocio' });
  const negocioId = await obtenerNegocioIdPorSlug(slug);
  // Un slug inexistente y un negocio sin restaurante responden IGUAL: la
  // pantalla pública no confirma qué negocios existen.
  if (!negocioId || !(await negocioEstaActivo(negocioId)) || (await obtenerEstadoModulo(negocioId, 'restaurante')) !== 'activo') {
    return res.status(404).json({ error: 'Restaurante no disponible', code: 'RESTAURANTE_NO_DISPONIBLE' });
  }
  res.json({ negocio: await obtenerNombreNegocio(negocioId), meseros: await listarMeserosEstacion(negocioId) });
});

app.post('/api/auth/mesero/login',
  // Freno al tanteo de PIN de 4-6 dígitos. En memoria del proceso, como el
  // resto de rateLimit del proyecto: con varias instancias el límite es por
  // instancia (documentado; sin Redis nuevo). La llave incluye el negocio
  // para que un atacante no deje sin servicio a otros restaurantes.
  rateLimitMiddleware(req => `mesero-pin:${req.ip}:${String(req.body?.negocio || '').trim().toLowerCase()}`, LIMITE_PIN_INTENTOS, VENTANA_PIN_MS),
  async (req, res) => {
  const { negocio, meseroUsuarioId, pin } = req.body || {};
  const slug = String(negocio || '').trim().toLowerCase();
  const generico = { error: 'Mesero o PIN incorrecto', code: 'CREDENCIALES_INVALIDAS' };
  if (!slug || !meseroUsuarioId || !pin) return res.status(401).json(generico);

  const negocioId = await obtenerNegocioIdPorSlug(slug);
  if (!negocioId) return res.status(401).json(generico);
  // Negocio suspendido o módulo apagado: sí se distingue, porque es un estado
  // operativo que el personal necesita entender (y no revela credenciales).
  if (!(await negocioEstaActivo(negocioId)) || (await obtenerEstadoModulo(negocioId, 'restaurante')) !== 'activo') {
    return res.status(403).json({ error: 'Restaurante no disponible', code: 'RESTAURANTE_NO_DISPONIBLE' });
  }
  // Antes de mirar el PIN: el lugar se toma por mesero (cuenta también el PIN
  // de «abrir mesa») y por estación, con el negocio ya resuelto (el nombre con
  // espacios ya no abre otra llave).
  const devolverPin = await tomarLugares([
    { clave: `mesero-pin:mesero:${negocioId}:${String(meseroUsuarioId)}`, limite: PIN_MESERO_INTENTOS, ventanaMs: QUINCE_MIN_MS },
    { clave: `mesero-pin:estacion:${negocioId}:${req.ip}`, limite: PIN_ESTACION_INTENTOS, ventanaMs: QUINCE_MIN_MS },
  ]);
  if (!devolverPin) {
    console.warn(`[Estacion] intentos agotados negocio=${negocioId}`);
    return res.status(429).json(MSJ_DEMASIADOS);
  }
  const mesero = await meseroVigente(String(meseroUsuarioId), negocioId);
  const pinOk = mesero ? await verificarPinMesero(mesero.id, negocioId, String(pin)) : false;
  if (mesero && pinOk) await devolverPin();
  if (!mesero || !pinOk) {
    // Mesero inexistente, de otro negocio, inactivo o PIN equivocado: mismo
    // 401 y el mismo texto. El log no incluye el PIN ni el hash.
    console.warn(`[Estacion] intento de acceso rechazado negocio=${negocioId}`);
    return res.status(401).json(generico);
  }

  const token = crearTokenSesion({ usuarioId: mesero.id, negocioId, rol: 'mesero', est: true });
  setCookieSesion(res, token);
  console.log(`[Estacion] sesion_mesero_iniciada negocio=${negocioId} usuario=${mesero.id}`);
  res.json({ ok: true, mesero: { id: mesero.id, nombre: mesero.nombre }, negocio: await obtenerNombreNegocio(negocioId) });
});

app.post('/api/auth/mesero/logout', async (req, res) => {
  const token = leerCookieSesion(req);
  if (token) await cerrarSesion(token);
  limpiarCookieSesion(res);
  res.json({ ok: true });
});

app.post('/api/auth/negocio/login', async (req, res) => {
  const { email, password, negocioId, preAuth } = req.body;
  try {
    let usuarioId;

    if (preAuth) {
      usuarioId = verificarTokenPreAuth(preAuth);
      if (!usuarioId) {
        return res.status(401).json({ error: 'Selección de negocio inválida o expirada — inicia sesión de nuevo' });
      }
    } else {
      if (!email || !password) {
        return res.status(400).json({ error: 'email y password son requeridos' });
      }
      // Fase 1, bloque 2: el lugar se toma ANTES de calcular nada, por correo
      // y por conexión, y se guarda en la base. Bloqueado o no, exista o no el
      // correo, la respuesta es la misma; y el cálculo (async, sin congelar el
      // proceso) se hace igual contra un señuelo si la cuenta no existe.
      const llaveCuenta = `login-cuenta:${normalizarEmail(String(email))}`;
      const devolverLogin = await tomarLugares([
        { clave: llaveCuenta, limite: LOGIN_INTENTOS_CUENTA, ventanaMs: QUINCE_MIN_MS },
        { clave: `login-ip:${req.ip}`, limite: LOGIN_INTENTOS_IP, ventanaMs: QUINCE_MIN_MS },
      ]);
      if (!devolverLogin) {
        console.warn('[Login] intentos agotados (correo o conexión)');
        return res.status(429).json(MSJ_DEMASIADOS);
      }
      const usuario = await obtenerUsuarioPorEmail(email);
      const valida = await verifyPasswordAsync(String(password), usuario?.activo ? usuario.password_hash : null);
      if (!usuario || !usuario.activo || !valida) {
        return res.status(401).json({ error: 'Correo o contraseña incorrectos' });
      }
      await devolverLogin();
      await limpiarLlave(llaveCuenta);
      usuarioId = usuario.id;
    }

    const negocios = await obtenerNegociosDeUsuario(usuarioId);
    if (!negocios.length) {
      return res.status(403).json({ error: 'El usuario no pertenece a ningún negocio activo' });
    }

    // Si el cliente indicó explícitamente un negocioId, se valida pertenencia
    // real SIEMPRE — sin importar si el usuario tiene uno o varios negocios.
    // Nunca se ignora un negocioId inválido a favor de auto-seleccionar otro:
    // eso confundiría a un cliente que cree haber entrado a un negocio al
    // que en realidad no tiene acceso.
    if (negocioId) {
      const elegido = negocios.find(n => n.negocio_id === negocioId);
      if (!elegido) {
        return res.status(403).json({ error: 'El usuario no pertenece al negocio solicitado' });
      }
      const token = crearTokenSesion({ usuarioId, negocioId: elegido.negocio_id, rol: elegido.rol });
      setCookieSesion(res, token);
      return res.json({ ok: true, negocioId: elegido.negocio_id, negocioNombre: elegido.nombre, rol: elegido.rol });
    }

    // Sin negocioId y un solo negocio — auto-seleccionar, sesión de inmediato.
    if (negocios.length === 1) {
      const n = negocios[0];
      const token = crearTokenSesion({ usuarioId, negocioId: n.negocio_id, rol: n.rol });
      setCookieSesion(res, token);
      return res.json({ ok: true, negocioId: n.negocio_id, negocioNombre: n.nombre, rol: n.rol });
    }

    // Sin negocioId y varios negocios — devolver selector + preAuth.
    const preAuthToken = crearTokenPreAuth(usuarioId);
    res.json({
      ok: true,
      requiereSeleccion: true,
      preAuth: preAuthToken,
      negocios: negocios.map(n => ({ negocioId: n.negocio_id, nombre: n.nombre, rol: n.rol })),
    });
  } catch (e) {
    console.error('[POST /api/auth/negocio/login] Error:', e.message);
    res.status(500).json({ error: 'Error interno al iniciar sesión' });
  }
});

// negocioId (Auditoría P0 complementaria, push): se lee del propio token
// de sesión (antes de revocarlo), nunca del body -- así se sabe de qué
// negocio desvincular la suscripción sin volver a confiar en el cliente.
// Si el navegador no manda endpoint, no se borra nada (nunca se adivina
// ni se borran otras suscripciones del mismo negocio).
app.post('/api/auth/negocio/logout', async (req, res) => {
  // Revocar el token en sí (no solo borrar la cookie) — si no se hace esto,
  // la misma cookie reenviada después de logout (p. ej. por el botón Atrás
  // restaurando una página cacheada) seguiría siendo válida hasta su
  // expiración natural.
  const auth = req.headers['authorization'];
  const tokenBearer = (auth && auth.startsWith('Bearer ')) ? auth.slice(7) : null;
  const token = leerCookieSesion(req) || tokenBearer;

  const { endpoint } = req.body || {};
  if (endpoint) {
    const payload = verificarTokenSesion(token);
    if (payload?.negocioId) {
      await eliminarSuscripcionPush(endpoint, payload.negocioId).catch(() => {});
    }
  }

  await cerrarSesion(token);
  limpiarCookieSesion(res);
  res.json({ ok: true });
});

// ─── Cambio de sucursal sin volver a iniciar sesión (21-nov-2026) ──────────
// Para quien pertenece a varias sucursales (el dueño): el panel muestra un
// botón con la sucursal actual y la cambia aquí. La lista y la validación
// salen de sus membresías (services/cambioSucursal.js); el negocio elegido
// nunca se acepta sin estar en esa lista. La sesión de soporte (Superadmin) y
// la de la estación de meseros no cambian por aquí: tienen su propia puerta.
app.get('/api/auth/sucursales', requireSesionNegocio(), async (req, res) => {
  try {
    // Soporte y la sesión con PIN de un aparato (177, de UNA sucursal) no cambian.
    if (req.esSoporte || req.aparatoId) return res.json({ actual: req.negocioId, puedeCambiar: false, puedeAbrirSuperadmin: false, sucursales: [] });
    const [sucursales, puedeAbrirSuperadmin] = await Promise.all([
      sucursalesParaCambio(req.usuarioId, req.negocioId),
      esSuperadmin(req.usuarioId),
    ]);
    // Solo navegación. /superadmin conserva sus comprobaciones de sesión y 2FA.
    res.json({ actual: req.negocioId, puedeCambiar: sucursales.length > 1, puedeAbrirSuperadmin, sucursales });
  } catch (e) {
    console.error('[GET /api/auth/sucursales] Error:', e.message);
    res.status(500).json({ error: 'No se pudieron leer tus sucursales' });
  }
});

app.post('/api/auth/cambiar-sucursal', rateLimitMiddleware(req => `cambio-suc:${req.ip}`, 30, 60 * 1000), requireSesionNegocio(),
  async (req, res) => {
    try {
      if (req.esSoporte) {
        return res.status(403).json({ error: 'Una sesión de soporte no cambia de sucursal: sal a Superadmin y entra a la otra', code: 'SOPORTE_NO_CAMBIA' });
      }
      if (req.aparatoId) {
        return res.status(403).json({ error: 'Este aparato es de una sola sucursal: para la otra, entra con tu correo', code: 'APARATO_NO_CAMBIA' });
      }
      // Solo la sesión del panel (cookie): es la que se reemplaza.
      const tokenActual = leerCookieSesion(req);
      const payload = verificarTokenSesion(tokenActual);
      if (!payload || payload.negocioId !== req.negocioId) {
        return res.status(401).json({ error: 'Inicia sesión de nuevo para cambiar de sucursal', code: 'SESION_SIN_COOKIE' });
      }
      const destino = typeof req.body?.negocioId === 'string' ? req.body.negocioId.trim() : '';
      if (!destino) return res.status(400).json({ error: 'Falta la sucursal', code: 'SUCURSAL_REQUERIDA' });

      const sucursales = await sucursalesParaCambio(req.usuarioId, req.negocioId);
      const elegida = sucursales.find(s => s.negocioId === destino);
      if (!elegida) {
        return res.status(403).json({ error: 'No tienes acceso a esa sucursal', code: 'SUCURSAL_NO_PERMITIDA' });
      }
      const respuesta = { ok: true, negocioId: elegida.negocioId, negocioNombre: elegida.nombre, etiqueta: elegida.etiqueta, rol: elegida.rol };
      if (destino === req.negocioId) return res.json({ ...respuesta, sinCambio: true });

      const tokenNuevo = reemitirTokenSesion(payload, { negocioId: elegida.negocioId, rol: elegida.rol });
      if (!tokenNuevo) {
        return res.status(401).json({ error: 'Tu sesión caducó: inicia sesión de nuevo', code: 'SESION_CADUCADA' });
      }
      setCookieSesion(res, tokenNuevo);
      // La sesión anterior queda cerrada: la de esta sucursal ya no la usa nadie.
      await cerrarSesion(tokenActual);
      console.log(`[Sesion] cambio_sucursal usuario=${req.usuarioId} de=${req.negocioId} a=${elegida.negocioId} rol=${elegida.rol}`);
      res.json(respuesta);
    } catch (e) {
      console.error('[POST /api/auth/cambiar-sucursal] Error:', e.message);
      res.status(500).json({ error: 'No se pudo cambiar de sucursal' });
    }
  });

// ─── Invitación → crear contraseña (Fase 7) ─────────────────────────────────
// Públicas a propósito -- la seguridad no viene de exigir sesión (no puede
// haberla: el usuario todavía no tiene contraseña), sino de que el token de
// 256 bits es indistinguible de aleatorio y de un solo uso. Rate limit por
// IP en ambas para dificultar fuerza bruta sobre el espacio de tokens.
app.get('/api/auth/invitacion/:token', rateLimitMiddleware(req => `val-inv:${req.ip}`, 20, 60 * 1000), async (req, res) => {
  const resultado = await validarInvitacion(req.params.token);
  res.json(resultado);
});

app.post('/api/auth/crear-password', rateLimitMiddleware(req => `crear-pw:${req.ip}`, 10, 60 * 1000), async (req, res) => {
  const { token, password, passwordConfirm } = req.body;
  if (typeof token !== 'string' || !token) return res.status(400).json({ error: 'Token requerido' });
  if (typeof password !== 'string' || typeof passwordConfirm !== 'string') return res.status(400).json({ error: 'Contraseña requerida' });
  if (password !== passwordConfirm) return res.status(400).json({ error: 'Las contraseñas no coinciden' });
  try {
    await crearPasswordDesdeInvitacion(token, password);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'USADO') return res.status(409).json({ error: 'Este enlace ya fue utilizado' });
    if (e.code === 'EXPIRADO') return res.status(410).json({ error: 'Este enlace expiró' });
    if (e.code === 'INVALIDO') return res.status(404).json({ error: 'Enlace inválido' });
    if (e.code === 'PASSWORD_INVALIDA') return res.status(400).json({ error: e.message });
    console.error('[POST /api/auth/crear-password] Error:', e.message);
    res.status(500).json({ error: 'No se pudo crear la contraseña' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// RECUPERACIÓN DE CONTRASEÑA — "¿Olvidaste tu contraseña?"
//
// Solo para cuentas ADMINISTRATIVAS (correo + contraseña). Un mesero no
// entra por aquí: su acceso es un PIN sin correo y quien se lo repone es un
// administrador desde Usuarios. Son dos sistemas separados y este flujo
// nunca toca pin_hash.
//
// La respuesta de la solicitud es SIEMPRE la misma, exista o no la cuenta,
// esté activa o no, pertenezca a un negocio o a ninguno: decir "ese correo
// no existe" convierte el formulario en un detector de clientes de Xabor.
// Por la misma razón el trabajo (buscar, generar, enviar) se hace igual
// antes de responder, para no regalar la respuesta por su tiempo.
const RESET_MINUTOS = 60;

app.post('/api/auth/negocio/forgot-password',
  // Dos llaves a la vez: por IP (freno grueso al tanteo automatizado) y por
  // correo normalizado (evita bombardear el buzón de una persona concreta).
  // El límite por correo es el que de verdad protege al usuario; el de IP se
  // deja holgado a propósito porque un restaurante entero sale por la misma
  // IP y no debe quedarse sin recuperar contraseñas por culpa de un
  // compañero. Ninguno de los dos deja sin servicio a otros negocios.
  rateLimitMiddleware(req => `forgot-ip:${req.ip}`, 20, 15 * 60 * 1000),
  rateLimitMiddleware(req => `forgot-mail:${normalizarEmail(req.body?.email)}`, 3, 15 * 60 * 1000),
  async (req, res) => {
    const respuestaGenerica = { ok: true, mensaje: 'Si existe una cuenta asociada a ese correo, enviaremos instrucciones para restablecer la contraseña.' };
    try {
      const solicitud = await crearSolicitudResetPassword(req.body?.email);
      if (solicitud.creado) {
        const baseUrl = process.env.PUBLIC_URL || 'https://xabor.mx';
        const enlace = `${baseUrl}/restablecer-contrasena?token=${solicitud.token}`;
        // El correo puede fallar; la respuesta pública no cambia por eso.
        // El enlace NO se devuelve nunca por HTTP ni se escribe en logs.
        await enviarCorreoResetPassword({
          to: solicitud.usuario.email, nombre: solicitud.usuario.nombre, enlace, minutos: RESET_MINUTOS,
        }).catch(() => {});
      }
      res.json(respuestaGenerica);
    } catch (e) {
      // Ni siquiera un error interno debe distinguirse desde afuera.
      console.error('[POST /api/auth/negocio/forgot-password] Error:', e.message);
      res.json(respuestaGenerica);
    }
  });

// Estado del enlace, para que la pantalla sepa qué mostrar antes de pedir la
// contraseña nueva. Nunca devuelve correo ni negocio: solo el primer nombre.
app.get('/api/auth/reset-password/:token',
  rateLimitMiddleware(req => `val-reset:${req.ip}`, 20, 60 * 1000),
  async (req, res) => {
    res.json(await validarTokenReset(req.params.token));
  });

app.post('/api/auth/negocio/reset-password',
  rateLimitMiddleware(req => `reset-pw:${req.ip}`, 10, 60 * 1000),
  async (req, res) => {
    const { token, password, passwordConfirm } = req.body || {};
    if (typeof token !== 'string' || !token) return res.status(400).json({ error: 'Token requerido' });
    if (typeof password !== 'string' || typeof passwordConfirm !== 'string') return res.status(400).json({ error: 'Contraseña requerida' });
    if (password !== passwordConfirm) return res.status(400).json({ error: 'Las contraseñas no coinciden' });
    try {
      await restablecerPasswordConToken(token, password);
      // Mismos códigos que el flujo de invitación, para que la pantalla no
      // tenga que aprender un vocabulario nuevo.
      res.json({ ok: true });
    } catch (e) {
      if (e.code === 'USADO') return res.status(409).json({ error: 'Este enlace ya fue utilizado' });
      if (e.code === 'EXPIRADO') return res.status(410).json({ error: 'Este enlace expiró' });
      if (e.code === 'INVALIDO') return res.status(404).json({ error: 'Enlace inválido' });
      if (e.code === 'PASSWORD_INVALIDA') return res.status(400).json({ error: e.message });
      console.error('[POST /api/auth/negocio/reset-password] Error:', e.message);
      res.status(500).json({ error: 'No se pudo restablecer la contraseña' });
    }
  });

app.get('/api/auth/me', requireSesionNegocio(), async (req, res) => {
  const modulos = await obtenerModulosHabilitados(req.negocioId);
  // Nunca expone phone_number_id/token -- solo si el negocio tiene AMBOS
  // configurados. Sirve para que el panel muestre "pendiente de
  // configuración" en vez de un chat vacío ambiguo.
  const whatsappConfigurado = modulos.includes('whatsapp')
    ? !!(await obtenerCredencialesWhatsappNegocio(req.negocioId))
    : false;
  // soporte: true cuando la sesión es de la Central de Operaciones (un
  // superadmin dentro del panel de este negocio). El panel usa esto para
  // mostrar la barra "Estás administrando [NEGOCIO] como Superadmin" con el
  // botón de salida — nunca es información sensible (el propio usuario de
  // la sesión ya lo sabe).
  const respuesta = { usuarioId: req.usuarioId, negocioId: req.negocioId, rol: req.rol, modulos, whatsappConfigurado };
  // Permisos por persona (176): qué pantallas y acciones de administrador le
  // abre su perfil a este staff. Solo para mostrar u ocultar: cada ruta lo
  // vuelve a decidir (resolverNegocioSeguro + RUTAS_POR_PERMISO).
  respuesta.permisos = [...(req.permisos || [])];
  if (req.rol === 'staff') respuesta.perfil = perfilDe(req.membresia);
  // Fase 2 de usuarios (177): si este navegador es un aparato dado de alta de
  // ESTE negocio, el panel ofrece «Cambiar de usuario». entroConPin: la sesión
  // se abrió con PIN (no muestra el cambio de sucursal).
  const aparato = req.esSoporte ? null : await aparatoDeLaPeticion(req);
  respuesta.aparato = aparato && aparato.negocio_id === req.negocioId ? { nombre: aparato.nombre } : null;
  respuesta.entroConPin = !!req.aparatoId;
  // En una caja compartida la cabecera dice quién está dentro: es lo que
  // evita cobrar a nombre de otra persona. Solo en la sesión con PIN.
  if (req.aparatoId) respuesta.nombre = (await obtenerUsuarioPorId(req.usuarioId))?.nombre || null;
  // El plan del panel procede del alta verificada, nunca de un parámetro del
  // navegador ni del nombre de un preset asignado a un negocio anterior.
  try {
    const comercial=await consultarEstadoComercialBasico(req.negocioId);
    respuesta.planBasico = comercial?.plan==='basico';
    respuesta.planAutoservicio = comercial?.plan??null;
  } catch (e) {
    if (e.code !== '42P01') throw e;
    respuesta.planBasico = false;
  }
  // Xecador › Empleados: si ESTA sesión puede administrar el directorio (el
  // Superadmin requiere permiso explícito en sus negocios, nunca en soporte;
  // un staff, con el permiso «Personal»). Solo para mostrar u ocultar la
  // entrada: las rutas /api/personal/* lo deciden por su cuenta (personalRutas.js).
  respuesta.puedeAdministrarPersonal = await puedeAdministrarPersonal({
    rol: req.rol, esSoporte: req.esSoporte === true, usuarioId: req.usuarioId, negocioId: req.negocioId, modulos,
    permisos: req.permisos,
  });
  const { rows: negociosSesion } = await pool.query('SELECT nombre FROM negocios WHERE id = $1', [req.negocioId]);
  respuesta.negocioNombre = negociosSesion[0]?.nombre || req.negocioId;
  if (req.esSoporte) respuesta.soporte = { activo: true, negocioNombre: respuesta.negocioNombre };
  res.json(respuesta);
});

// Cierre manual de una sesión de soporte desde el panel del negocio (botón
// "Salir y volver a Superadmin" de la barra). Solo tiene efecto si la
// sesión actual ES de soporte — una sesión normal recibe 400 y no se toca.
app.post('/api/auth/soporte/salir', requireSesionNegocio(), async (req, res) => {
  if (!req.esSoporte) return res.status(400).json({ error: 'La sesión actual no es de soporte' });
  try {
    const token = leerCookieSesion(req);
    await cerrarSesionSoporte(token, req.usuarioId, 'salida manual desde el panel');
    await cerrarSesion(token);
    limpiarCookieSesion(res);
    res.json({ ok: true });
  } catch (e) {
    console.error('[Soporte] Error al salir:', e.message);
    res.status(500).json({ error: 'Error al cerrar la sesión de soporte' });
  }
});

// Diagnóstico de solo lectura para validar la exigencia de rol del nuevo
// middleware (requireSesionNegocio('admin')) — no expone ni modifica datos.
app.get('/api/auth/me/admin', requireSesionNegocio('admin'), (req, res) => {
  res.json({ ok: true, rol: req.rol });
});

// Gate legado para /api/* — a partir de Fase 4, CADA ruta trae su propio
// middleware de auth explícito (requireAuthSeguro/requireAdminSeguro/
// resolverNegocioSeguro/requireRepartidor, o es pública a propósito), así
// que este gate ya no necesita ser el mecanismo por defecto. Solo re-aplica
// el requireAuth legado a las pocas rutas de integración Rappi que aún no
// se migraron (ver auditoría de Fase 4 — no se tocaron porque disparan
// llamadas hacia Rappi y no están confirmadas como usadas por el panel
// actual). Cualquier ruta nueva que se agregue en el futuro DEBE traer su
// propio middleware — este gate ya no la protege por omisión.
const RUTAS_LEGADO_SOLAMENTE = [
  '/rappi/stockout',
  '/rappi/subir-catalogo',
  '/rappi/actualizar-schedule',
  '/rappi/estado-tienda',
  '/rappi/setup-webhooks',
];
app.use('/api', (req, res, next) => {
  if (RUTAS_LEGADO_SOLAMENTE.includes(req.path)) {
    return requireAuth(req, res, next);
  }
  next();
});

// Servir panel principal solo con sesión válida
app.get('/', (req, res) => {
  res.sendFile(join(__dirname, '../public/landing/index.html'));
});

app.get('/aviso-privacidad.html', (req, res) => {
  res.sendFile(join(__dirname, '../public/landing/aviso-privacidad.html'));
});

// ─── Marca ──────────────────────────────────────────────────────────────────
// Los assets viven en public/brand (fuente única) y ya se sirven bajo
// /public/brand. Estas tres rutas existen porque los navegadores, los
// lectores de RSS y los bots piden estas direcciones EXACTAS sin mirar el
// HTML: /favicon.ico es la que pide una pestaña antes de leer la página, y
// hasta ahora respondía 404 — por eso seguía viéndose el icono viejo que el
// navegador tenía guardado. No se duplica el archivo: se sirve el mismo.
//
// Cache-Control corto: si la marca vuelve a cambiar, un día basta para que
// todos lo vean sin tener que pedirle a nadie que limpie su caché.
const ASSET_MARCA = (archivo) => (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(join(__dirname, '../public/brand/', archivo));
};
app.get('/favicon.ico', ASSET_MARCA('favicon.ico'));
app.get('/apple-touch-icon.png', ASSET_MARCA('xabor-icono-180.png'));
app.get('/apple-touch-icon-precomposed.png', ASSET_MARCA('xabor-icono-180.png'));
app.get('/site.webmanifest', ASSET_MARCA('site.webmanifest'));

app.get('/login', (req, res) => {
  res.sendFile(join(__dirname, '../panel/login-negocio.html'));
});

app.get('/app', async (req, res) => {
  const token = leerCookieSesion(req);
  const payload = token ? verificarTokenSesion(token) : null;
  if (payload?.negocioId && !(await accesoComercialBasico(payload.negocioId))) {
    return res.redirect(302, '/suscripcion-basico');
  }
  res.sendFile(join(__dirname, '../panel/index.html'));
});

// El HTML no contiene datos; las APIs validan sesión, plan y módulos en cada operación.
app.get(['/basico', '/basico.html'], (_req,res)=>{
  res.set('Cache-Control','private, no-store');
  res.redirect(302, '/app');
});

registrarRutasTicketVenta(app, { requireAuthSeguro, requireSesionNegocio, requireModulo });

// Xabor Finanzas — SPA independiente (auth client-side, igual que panel principal)
app.get('/finanzas', (req, res) => {
  res.sendFile(join(__dirname, '../panel/finanzas.html'));
});

// Panel de superadmin — completamente separado de /app (panel/index.html).
// Servir el HTML aquí no expone nada: la página está vacía de datos hasta
// que su JS llama a /api/superadmin/*, y esas rutas exigen requireSuperadmin
// real. Un admin de negocio o staff que entre a esta URL directamente ve la
// página cargar y de inmediato un 401/403 en cada llamada -- nunca datos.
// Estación de meseros: /mesero/<slug-del-negocio>. El slug identifica al
// negocio ANTES de pedir el PIN -- sin él no hay autenticación posible.
app.get('/mesero/:slug', (req, res) => {
  res.sendFile(join(__dirname, '../panel/mesero.html'));
});
app.get('/mesero', (req, res) => {
  res.sendFile(join(__dirname, '../panel/mesero.html'));
});

// Espacio de trabajo de Restaurante. Es la MISMA pantalla para el mesero que
// entró por /mesero/<slug> y para el admin que la abre desde /app: una sola
// UI operativa, con las acciones que cada rol puede ejecutar de verdad.
// /mesas.html sigue sirviendo el mismo archivo (enlaces y tablets antiguas).
app.get('/restaurante', (req, res) => {
  res.sendFile(join(__dirname, '../panel/mesas.html'));
});

app.get('/superadmin', (req, res) => {
  res.sendFile(join(__dirname, '../panel/superadmin.html'));
});

// Xecador — directorio de empleados. Página propia, fuera de /app: no abre
// el WebSocket de comandas ni imprime nada. Servir el HTML no expone datos:
// la página está vacía hasta que su JS llama a /api/personal/*, y esas rutas
// exigen sesión de administrador y el módulo encendido.
app.get('/personal', (req, res) => {
  res.sendFile(join(__dirname, '../panel/personal.html'));
});

// Autorizaciones a distancia de Mesas (140): la página del celular del
// supervisor. Fuera de /app, como /personal: no abre el WebSocket de comandas
// ni imprime nada, y está vacía hasta que su JS llama a
// /api/restaurante/autorizaciones (solo administrador).
app.get('/autorizaciones', (req, res) => {
  res.sendFile(join(__dirname, '../panel/autorizaciones.html'));
});

// Bitácora de cuentas (175): qué se cambió en las cuentas de mesa después de
// imprimir la precuenta y quién, en vivo. Igual que /autorizaciones: fuera de
// /app (no abre el WebSocket de comandas ni imprime) y vacía hasta que su JS
// llama a /api/restaurante/bitacora-precuenta (solo administrador).
app.get('/bitacora-cuentas', (req, res) => {
  res.sendFile(join(__dirname, '../panel/bitacora-cuentas.html'));
});

// Página pública de creación de contraseña -- el token vive en la query
// string y se valida client-side vía GET /api/auth/invitacion/:token; el
// HTML en sí no contiene ningún dato sensible.
app.get('/crear-password', (req, res) => {
  res.sendFile(join(__dirname, '../panel/crear-password.html'));
});

app.get('/suscripcion-basico', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(join(__dirname, '../panel/suscripcion-basico.html'));
});
app.get('/empezar', (_req,res)=>{
  res.set('Cache-Control','private, no-store');
  res.sendFile(join(__dirname,'../panel/empezar.html'));
});
registrarRutasOnboardingAutoservicio(app,{requireSesionNegocio});

app.get(['/registro-basico','/registro'], (_req, res) => {
  res.sendFile(join(__dirname, '../panel/registro-basico.html'));
});
app.get('/activar-basico', (_req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(join(__dirname, '../panel/activar-basico.html'));
});

// Página pública para restablecer la contraseña olvidada. Mismo criterio que
// /crear-password: el token viaja en la query string y se valida contra
// GET /api/auth/reset-password/:token; el HTML en sí no contiene nada.
app.get('/restablecer-contrasena', (req, res) => {
  res.sendFile(join(__dirname, '../panel/restablecer-password.html'));
});

// Salud del servidor
// El puerto solo se abre cuando el bootstrap terminó (ver "Inicio" al final
// del archivo), así que si esta ruta responde, la aplicación ya está lista:
// `listo` lo hace explícito para quien mire el healthcheck.
app.get('/health', (req, res) => res.json({ status: 'ok', listo: appReady, timestamp: new Date().toISOString() }));

// ─── Captura pública de prospectos (landing) ───────────────────────────────
// Endpoint público (sin sesión) -- reemplaza el flujo anterior de mailto:.
// La persistencia en PostgreSQL es la fuente de verdad; el correo a
// hola@xabor.mx es una notificación secundaria que nunca bloquea ni
// condiciona la respuesta 201 (ver enviarNotificacionNuevoProspecto).
const TIPOS_NEGOCIO_PROSPECTO = ['Restaurante', 'Cafetería', 'Cocina', 'Repostería', 'Florería', 'Otro negocio con pedidos por WhatsApp'];
const VOLUMENES_PROSPECTO = ['Menos de 10', 'Entre 10 y 30', 'Entre 30 y 60', 'Más de 60'];
const TIEMPO_MINIMO_LLENADO_MS = 1200;

function limpiarTexto(v, maxLen) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t || t.length > maxLen) return null;
  if (t.includes('<') || t.includes('>')) return null; // "no aceptar HTML"
  return t;
}

app.post(
  '/api/public/prospectos',
  rateLimitMiddleware(req => `prospecto:${req.ip}`, 6, 10 * 60 * 1000),
  rateLimitMiddleware(() => 'prospecto:global', 120, 10 * 60 * 1000, 'El formulario está recibiendo muchas solicitudes. Intenta de nuevo en unos minutos.'),
  async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};

      // Honeypot: un bot que llena todos los campos llenará también este,
      // invisible para una persona real. Se responde éxito sin persistir
      // nada -- un rechazo explícito (400/403) le enseñaría al bot cuál
      // campo evitar la próxima vez.
      if (typeof body.empresaWeb === 'string' && body.empresaWeb.trim()) {
        return res.status(201).json({ ok: true, message: 'Recibimos tus datos. Nos pondremos en contacto contigo.' });
      }

      // Tiempo mínimo de llenado: si el formulario se envía más rápido de
      // lo humanamente posible, se trata igual que el honeypot (éxito
      // silencioso, sin persistir). Si el cliente no manda el timestamp
      // (JS deshabilitado, integración distinta), no se bloquea por esto
      // solo -- el honeypot y el rate limit siguen aplicando.
      if (typeof body.cargadoEn === 'number' && Number.isFinite(body.cargadoEn)) {
        if (Date.now() - body.cargadoEn < TIEMPO_MINIMO_LLENADO_MS) {
          return res.status(201).json({ ok: true, message: 'Recibimos tus datos. Nos pondremos en contacto contigo.' });
        }
      }

      const nombre = limpiarTexto(body.nombre, 120);
      const negocio = limpiarTexto(body.negocio, 150);
      const ciudad = limpiarTexto(body.ciudad, 100);
      const telefonoBruto = typeof body.telefono === 'string' ? body.telefono.trim() : '';
      // Normalización sin asumir país: solo se conservan dígitos y un
      // '+' inicial opcional -- nunca se agrega una lada por defecto.
      const telefono = telefonoBruto.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
      const tipoNegocio = typeof body.tipoNegocio === 'string' ? body.tipoNegocio.trim() : '';
      const volumenMensajes = typeof body.volumenMensajes === 'string' ? body.volumenMensajes.trim() : '';
      const comentario = body.comentario ? limpiarTexto(body.comentario, 800) : null;
      if (body.comentario && comentario === null) {
        return res.status(400).json({ error: 'El comentario es demasiado largo o contiene caracteres no permitidos.' });
      }

      if (!nombre) return res.status(400).json({ error: 'El nombre es requerido.' });
      if (!negocio) return res.status(400).json({ error: 'El nombre del negocio es requerido.' });
      if (!ciudad) return res.status(400).json({ error: 'La ciudad es requerida.' });
      if (telefono.length < 7 || telefono.length > 20) return res.status(400).json({ error: 'El teléfono no es válido.' });
      if (!TIPOS_NEGOCIO_PROSPECTO.includes(tipoNegocio)) return res.status(400).json({ error: 'Selecciona un tipo de negocio válido.' });
      if (volumenMensajes && !VOLUMENES_PROSPECTO.includes(volumenMensajes)) return res.status(400).json({ error: 'Selecciona una opción válida de volumen de mensajes.' });

      // Solo se aceptan los campos esperados -- cualquier otra clave en el
      // body se ignora silenciosamente (nunca se persiste "tal cual").
      const ipHash = createHmac('sha256', PANEL_SECRET).update(String(req.ip || '')).digest('hex');
      const userAgentResumen = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 160) : null;

      const { creado, prospecto } = await crearProspectoComercial({
        nombre, negocio, ciudad, telefono, tipoNegocio,
        volumenMensajes: volumenMensajes || null, comentario, origen: 'landing',
        ipHash, userAgentResumen,
      });

      if (creado) {
        // Notificación asíncrona -- no se espera (await) su resultado
        // porque nunca debe demorar ni condicionar la respuesta 201; el
        // prospecto ya quedó guardado antes de esta línea.
        enviarNotificacionNuevoProspecto({
          id: prospecto.id, nombre, negocio, ciudad, telefono, tipoNegocio,
          volumenMensajes, comentario, createdAt: prospecto.created_at,
        }).then(r => marcarCorreoProspectoEnviado(prospecto.id, !!r.enviado))
          .catch(e => console.error('[Leads] Error notificando prospecto (registro ya guardado):', e.message));
      }

      res.status(201).json({ ok: true, message: 'Recibimos tus datos. Nos pondremos en contacto contigo.' });
    } catch (e) {
      console.error('[Leads] Error al procesar prospecto:', e.message);
      res.status(500).json({ error: 'No pudimos procesar tu solicitud. Intenta de nuevo más tarde.' });
    }
  }
);

// POST /chat («chat de prueba sin Twilio») se ELIMINÓ: era público, sin sesión
// ni límite, llamaba al modelo con el prompt del negocio por defecto, guardaba
// cada mensaje en memoria sin tope y registraba el pedido con el negocioId que
// escribiera el propio modelo. No tenía consumidores. Para probar el bot: el
// simulador del panel (/api/admin/bot-simulador/*, solo administrador) o, en
// local, `npm run chat` (src/agent/chat-test.js, sin HTTP).

// Ver todos los pedidos
// Fase 6 — aislamiento del tablero: el negocio SIEMPRE se toma de
// req.negocioId (resuelto por requireAuthSeguro a partir de la sesión
// validada), nunca de query/body/header/params. Esta ruta antes no tenía
// NINGÚN middleware de auth -- se agrega aquí porque sin sesión no hay
// forma de saber de qué negocio pedir el tablero (y sin ella,
// obtenerPedidos(undefined) ya devuelve [] por diseño, nunca el arreglo
// completo).
app.get('/pedidos', requireAuthSeguro, requireModulo('pos'), (req, res) => {
  res.json(obtenerPedidos(req.negocioId));
});

// Cambiar estado de un pedido (desde el panel)
// Fase 6: un pedido inexistente y un pedido de otro negocio responden
// exactamente igual (404 genérico) para no revelar si el folio existe en
// otro negocio -- ver actualizarEstadoPedido en orderManager.js, que ya
// devuelve null en ambos casos.
app.patch('/pedidos/:id/estado', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  const { estado } = req.body;
  const estadosValidos = ['nuevo', 'en_preparacion', 'listo', 'entregado'];
  if (!estadosValidos.includes(estado)) {
    return res.status(400).json({ error: 'Estado inválido' });
  }
  // La base manda (auditoría del 28-sep): un pedido que ya se canceló —en
  // otra pantalla, o porque venció su enlace de pago— puede seguir en la
  // memoria con su estado viejo, y un clic lo mandaba de vuelta a cocina.
  // Se retira del tablero de todos y se dice por qué.
  const situacion = await situacionPedidoActivo(req.params.id, req.negocioId);
  if (situacion?.estado === 'cancelado') {
    if (retirarPedidoDeMemoria(req.params.id, req.negocioId)) {
      broadcastNegocio(req.negocioId, { tipo: 'cancelar_pedido', id: req.params.id, motivo: 'ya estaba cancelado' });
    }
    return res.status(409).json({ error: 'Este pedido ya está cancelado: no puede cambiar de estado', codigo: 'PEDIDO_CANCELADO' });
  }
  // No sale de la sucursal sin cobrar (28-sep, con Mario): «entregado» es
  // que se lo llevó el cliente o el repartidor, y en ese momento el dinero ya
  // tiene que estar registrado. La tarjeta solo ofrece «Entregado» después
  // de «Cobrar»; esto cubre una pantalla vieja o cualquier otro llamador.
  if (estado === 'entregado' && situacion && seCobraEnMostrador(situacion)) {
    return res.status(409).json({ error: 'Este pedido no está cobrado: cóbralo antes de entregarlo', codigo: 'PEDIDO_SIN_COBRO' });
  }
  // El estado de antes, de la MEMORIA (se actualiza al instante; la base va
  // detrás): con él, un doble clic no le manda el aviso al cliente dos veces.
  const estadoAnterior = obtenerPedidos(req.negocioId).find(p => p.id === req.params.id)?.estado ?? situacion?.estado;
  let pedido;
  try {
    pedido = actualizarEstadoPedido(req.params.id, estado, req.negocioId);
  } catch (e) {
    // Invariante tienda_online (orderManager): un pedido de la tienda en
    // línea sin pagar no puede moverse a cocina desde el panel.
    if (e.codigo === 'PAGO_PENDIENTE') {
      return res.status(409).json({ error: e.message, codigo: 'PAGO_PENDIENTE' });
    }
    throw e;
  }
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });

  // Aviso al cliente por WhatsApp (avisosEstadoPedido.js): «listo» en espera
  // de recolección y, a domicilio, «va en camino» cuando se entrega al
  // repartidor (decisión de Mario, 15-oct-2026). Solo después de que el
  // cambio quedó hecho y solo si de verdad cambió de estado.
  const avisoCliente = estadoAnterior === estado ? null : mensajeEstadoParaCliente(pedido, estado);
  if (avisoCliente) {
    const tel = pedido.cliente.telefono;
    try {
      // Fase A: credenciales propias del negocio de la sesión -- nunca
      // caché global. Sin integración propia, se omite en silencio
      // (nunca bloquea el cambio de estado del pedido, ya confirmado arriba).
      const credenciales = await obtenerCredencialesWhatsappNegocio(req.negocioId);
      if (credenciales) {
        await enviarMensaje(tel, avisoCliente, credenciales);
        console.log(`[Panel] Notificación "${estado}" enviada a ${tel} para ${pedido.id}`);
      } else {
        console.log(`[Panel] Notificación "${estado}" omitida — sin integración propia para negocio ${req.negocioId}`);
      }
    } catch (e) {
      console.error(`[Panel] Error notificando cliente (${estado}):`, e.message);
    }
  }

  if (estado === 'entregado') {
    autoemitirReciboSilencioso(req.negocioId, pedido.id || req.params.id, 'entrega_panel').catch(() => {});
  }

  res.json(pedido);
});

// ─── Cliente técnico para pedidos presenciales sin teléfono real ───────────
// clientes.telefono es VARCHAR(20) PRIMARY KEY GLOBAL (sin negocio_id en la
// clave) -- no se puede usar un solo literal 'presencial' para todos los
// negocios (colisiona entre ellos: el segundo negocio pisaría el nombre y
// pedidos de ambos apuntarían a la misma fila) ni el UUID completo de
// negocioId (36 caracteres, no cabe en VARCHAR(20)). Se deriva un hash
// corto y determinista del negocioId: el mismo negocio siempre produce el
// mismo identificador técnico (se reutiliza, nunca se duplica); negocios
// distintos siempre producen identificadores distintos. 'pos-' (4) + 12 hex
// = 16 caracteres, dentro del límite de VARCHAR(20) con margen. No es un
// UUID ni se puede revertir a uno -- no expone negocioId completo en UI ni
// logs. Nunca se acepta este valor desde el cliente: se deriva
// exclusivamente server-side a partir de un negocioId ya autenticado.
function idClienteTecnicoPresencial(negocioId) {
  return 'pos-' + createHash('sha256').update(negocioId).digest('hex').slice(0, 12);
}

// Pedido presencial — capturado desde el panel sin pasar por el bot
// rewards_telefono y rewards_nombre son opcionales — si se envían, el cliente
// quedará asignado en el pedido y los puntos se acumularán al entregar.
// ─── Módulo de restaurante: mesas, meseros, comandas, pagos divididos ───────
// (Frente C). Roles con el vocabulario actual (admin/staff): mesero=staff
// (abrir mesa, agregar, enviar comanda, ver mesas), caja/encargado=staff
// (cobrar, dividir, mover, cerrar -- hoy staff cubre ambos papeles),
// admin (cancelar items, reabrir, configurar). La separación fina
// mesero/caja llegará con la arquitectura de roles futura -- documentada,
// no bloqueada por este MVP. Todo gateado por requireModulo('restaurante').
function manejarErrorRestaurante(res, e) {
  const mapa = {
    MESA_OCUPADA: 409, CUENTA_NO_ENCONTRADA: 404, CUENTA_NO_ABIERTA: 409,
    SIN_ITEMS_PENDIENTES: 409, SALDO_PENDIENTE: 409, PAGO_EXCEDE_SALDO: 409,
    METODO_NO_HABILITADO: 400, MONTO_INVALIDO: 400, MESA_INVALIDA: 400,
    MESERO_INVALIDO: 400, ITEM_INVALIDO: 400, SIN_ITEMS: 400,
    PERSONA_INVALIDA: 400, PERSONAS_DESHABILITADAS: 400,
    MOTIVO_REQUERIDO: 400, ITEM_NO_CANCELABLE: 409, ITEM_NO_COMENTABLE: 409, ITEM_NO_EDITABLE: 409, CANTIDAD_INVALIDA: 400, PARTES_INVALIDAS: 400,
    VENTA_CONTABILIZADA: 409, SIN_VENTA_QUE_REVERTIR: 409,
    // Cobro (082): descuento de cuenta, efectivo recibido y ticket pagado.
    DESCUENTO_INVALIDO: 400, DESCUENTO_NO_AUTORIZADO: 403, DESCUENTO_INCOMPATIBLE: 409,
    EFECTIVO_INSUFICIENTE: 400, TICKET_NO_DISPONIBLE: 409,
    // División por consumo (083).
    ITEM_TIENE_COBRO: 409, DESCUENTO_CONGELADO: 409, REMANENTE_DIVIDIDO: 409, CONSUMO_YA_PAGADO: 409,
    // Quitar un platillo que dejaría la cuenta con más cobrado que consumo.
    CUENTA_YA_COBRADA: 409,
    MONTO_NO_COINCIDE: 409, PARTES_YA_FIJADAS: 409, PARTES_AGOTADAS: 409, NADA_QUE_COBRAR: 409,
    SELECCION_VACIA: 400, FRACCION_INVALIDA: 400, COBRO_INVALIDO: 400, COBRO_NO_ENCONTRADO: 404,
    // Precuentas de la cuenta dividida (una por persona).
    MODO_INVALIDO: 400, SIN_PERSONAS: 409,
    // Quitar o cambiar platillos con autorización (101).
    MOTIVO_INVALIDO: 400, PIN_REQUERIDO: 400, PIN_INCORRECTO: 401, PIN_BLOQUEADO: 429, SIN_AUTORIZACION: 403,
    REEMPLAZO_INVALIDO: 400, PIN_INVALIDO: 400, PIN_REPETIDO: 409, ROL_NO_AUTORIZA: 400, USUARIO_NO_ENCONTRADO: 404,
    // Liberar una mesa sin consumo (102).
    CUENTA_SIN_CONSUMO: 409, CUENTA_CON_CONSUMO: 409, CUENTA_CON_PAGOS: 409,
    // Pagos de mesa en dólares (126, services/dolares.js). TIPO_CAMBIO_CAMBIO
    // lleva en `detalle` el tipo de cambio vigente para que la pantalla se
    // corrija antes de reintentar.
    DOLARES_APAGADOS: 400, TIPO_CAMBIO_CAMBIO: 409, DOLARES_INVALIDOS: 400, DOLARES_NO_CUBREN: 400,
    PESOS_INVALIDOS: 400, PESOS_CUBREN_SOLOS: 400,
    // Candado de precuenta y cobro identificado (140, services/candadoPrecuenta.js).
    // CANDADO_PRECUENTA y PRECUENTA_VENCIDA llevan en `detalle` el folio de
    // la precuenta para que la pantalla pida la clave de un supervisor.
    CANDADO_PRECUENTA: 409, PRECUENTA_VENCIDA: 409, CUENTA_CAMBIO: 409,
    COBRA_REQUERIDO: 400, COBRA_PIN_INCORRECTO: 401, MESA_FUERA_DE_TABLERO: 400,
    // Autorización a distancia (140).
    AUTORIZACION_REMOTA_INVALIDA: 409, AUTORIZACIONES_SATURADAS: 429, AUTORIZACION_NO_ENCONTRADA: 404,
    AUTORIZACION_NO_PENDIENTE: 409, DECISION_INVALIDA: 400, SIN_CLAVE_PROPIA: 409,
    // Quién hace el cambio tras la precuenta (175, services/bitacoraCuentas.js).
    // IDENTIFICACION_REQUERIDA lleva el folio en `detalle`: la pantalla pide
    // nombre y PIN y reintenta.
    IDENTIFICACION_REQUERIDA: 409, QUIEN_PIN_INCORRECTO: 401, QUIEN_REQUERIDO: 400,
  };
  const status = mapa[e.code];
  // `detalle` (cuando existe) lleva lo necesario para que la caja refresque
  // su pantalla: qué renglón ya se cobró, cuánto queda, qué importe esperaba.
  if (status) return res.status(status).json({ error: e.message, code: e.code, ...(e.detalle ? { detalle: e.detalle } : {}) });
  // Modificadores de menu: mismas reglas que en POS (una sola implementacion).
  if (e instanceof ModificadoresError) return res.status(400).json({ error: e.message, code: e.codigo });
  console.error('[Restaurante] Error:', e.message);
  return res.status(500).json({ error: 'Error interno del módulo de restaurante' });
}

// ─── Candado de precuenta y cobro identificado (140) ────────────────────────
// La clave de supervisor viaja como `supervisor_pin` y solo se verifica si
// viene: el servicio decide, con la cuenta bloqueada, si hacía falta. Solo
// vale la de un administrador del negocio (ROLES_SUPERVISOR).
async function supervisorDelCuerpo(req) {
  // Autorización a distancia: `autorizacion_id` de una solicitud que un
  // administrador ya autorizó desde su celular. Aquí solo se lee quién fue; el
  // servicio la valida contra ESTA acción y la gasta con la cuenta bloqueada.
  const remota = req.body?.autorizacion_id;
  if (remota !== undefined && remota !== null && remota !== '') {
    const a = await estadoAutorizacionRemota(req.negocioId, remota).catch(() => null);
    if (!a || a.estado !== 'autorizada' || a.cuentaId !== req.params.cuentaId) {
      throw Object.assign(new Error('La autorización a distancia ya se usó, venció o era para otra cuenta. Pídela otra vez.'),
        { code: 'AUTORIZACION_REMOTA_INVALIDA' });
    }
    return { id: a.resueltaPorId, nombre: a.resueltaPorNombre, rol: 'admin', remota: a.id };
  }
  const pin = req.body?.supervisor_pin;
  if (pin === undefined || pin === null || pin === '') return null;
  return verificarPinAutorizacion(req.negocioId, String(pin), `sup:${req.usuarioId || 'sin-usuario'}:${req.ip}`, { roles: ROLES_SUPERVISOR });
}

// La caja pidió la autorización a distancia (`pedir_autorizacion: true`) y la
// acción la necesitaba: en vez del 409 se guarda la solicitud que armó el
// servicio y se responde 202 con su id. Si la acción ya no la necesitaba, ni
// llega aquí: se aplicó normal.
async function responderAccionMesa(req, res, e) {
  if (req.body?.pedir_autorizacion === true && e?.solicitud && req.params.cuentaId) {
    try {
      const a = await crearAutorizacionRemota({
        negocioId: req.negocioId, cuentaId: req.params.cuentaId, solicitud: e.solicitud, usuarioId: req.usuarioId || null,
      });
      if (!a.repetida) {
        broadcastNegocio(req.negocioId, { tipo: 'autorizacion_remota', id: a.id, cuentaId: req.params.cuentaId, estado: 'pendiente' },
          { soloAdmin: true });
      }
      return res.status(202).json({
        ok: false, code: 'AUTORIZACION_SOLICITADA',
        error: 'Se pidió la autorización. Un supervisor la puede dar desde su celular en /autorizaciones.',
        autorizacion: { id: a.id, segundosRestantes: a.segundosRestantes }, motivo: e.message,
      });
    } catch (e2) { return manejarErrorRestaurante(res, e2); }
  }
  return manejarErrorRestaurante(res, e);
}
// Con 'restaurante_cobro_identificado', cobrar y cerrar piden `cobra`:
// { usuario_id, pin } de quien cobra, aunque la sesión sea de otra persona.
async function quienCobra(req) {
  const { cobroIdentificado } = await banderasMesas(req.negocioId);
  if (!cobroIdentificado) return null;
  const c = req.body?.cobra || {};
  return verificarPersonaCobro(req.negocioId, c.usuario_id, c.pin, `cobra:${req.usuarioId || 'sin-usuario'}:${req.ip}`);
}
const sesionRestaurante = (req) => ({ usuarioId: req.usuarioId || null, rol: req.rol || null });
// Quién hace el cambio (175): `quien` = { usuario_id, pin } de la persona,
// aunque la sesión sea de otra. Se verifica aquí, fuera de la transacción;
// el servicio decide si hacía falta. Nunca se toma ya resuelto del cuerpo.
const quienCambiaDelCuerpo = (req) =>
  verificarQuienCambia(req.negocioId, req.body?.quien, `cambia:${req.usuarioId || 'sin-usuario'}:${req.ip}`);

app.get('/api/restaurante/mesas', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try { res.json(await listarMesas(req.negocioId)); } catch (e) { manejarErrorRestaurante(res, e); }
});

app.get('/api/restaurante/ordenes-persona', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try { res.json({ habilitado: await ordenesPorPersonaHabilitadas(req.negocioId, pool) }); }
  catch (e) { manejarErrorRestaurante(res, e); }
});

// Personas que pueden atender una mesa en este negocio (para el selector).
// Nunca expone PIN ni hash: solo id, nombre, rol y si tiene PIN configurado.
app.get('/api/restaurante/meseros', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const meseros = await listarMeserosDelNegocio(req.negocioId);
    // El usuario de la sesión solo se sugiere si REALMENTE pertenece a este
    // negocio: un superadmin en sesión de soporte no puede autoasignarse.
    // En sesión de estación no hay nada que elegir: el mesero ya se identificó
    // con su PIN al entrar.
    // El nombre del negocio y el de quien opera son datos que esa persona ya
    // tiene delante (está dentro del local, con su sesión abierta): sirven
    // para que la barra diga "Xabor · Restaurante — <negocio>" y "Mesero:
    // <nombre>" sin pedir otra ruta del panel, que un mesero no puede usar.
    const { rows: neg } = await pool.query('SELECT nombre FROM negocios WHERE id = $1', [req.negocioId]);
    const negocio = neg[0]?.nombre || null;
    if (req.esMesero) {
      return res.json({
        meseros: [], sugerido: req.usuarioId, sesionMesero: true,
        negocio, yo: { id: req.usuarioId, nombre: req.meseroNombre || null },
      });
    }
    const propio = await esMiembroActivoDelNegocio(req.usuarioId, req.negocioId);
    const yo = propio ? (meseros.find(m => m.id === req.usuarioId) || null) : null;
    res.json({
      meseros, sugerido: propio ? req.usuarioId : null, sesionMesero: false,
      negocio, yo: yo ? { id: yo.id, nombre: yo.nombre } : null,
    });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

app.post('/api/restaurante/mesas/abrir', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  const { mesa, personas, meseroUsuarioId, pin } = req.body || {};
  try {
    // Quién queda registrado como mesero -- decidido SIEMPRE en el servidor:
    //  a) sin mesero explícito: solo puede ser el usuario de la sesión, y
    //     solo si de verdad pertenece a este negocio. Un superadmin operando
    //     por soporte no pertenece, así que debe elegir un mesero local en
    //     vez de quedar él registrado en un tenant ajeno.
    //  b) el propio usuario de la sesión: ya está autenticado, no pide PIN.
    //  c) cualquier otro mesero del negocio: exige su PIN.
    // Sesión de estación: el mesero es quien está autenticado; no se le
    // vuelve a preguntar ni se acepta que abra a nombre de otro.
    if (req.esMesero) {
      const cuenta = await abrirMesa(req.negocioId, {
        mesaNumero: mesa, personas, meseroUsuarioId: req.usuarioId, abiertaPor: req.usuarioId,
      });
      return res.status(201).json({ ok: true, cuenta });
    }
    const propio = await esMiembroActivoDelNegocio(req.usuarioId, req.negocioId);
    let meseroId = meseroUsuarioId;
    if (!meseroId) {
      if (!propio) {
        return res.status(400).json({
          error: 'Selecciona el mesero que abre la mesa',
          code: 'MESERO_REQUERIDO',
        });
      }
      meseroId = req.usuarioId;
    } else if (meseroId !== req.usuarioId) {
      const devolverPin = await tomarLugares([
        { clave: `mesero-pin:mesero:${req.negocioId}:${String(meseroId)}`, limite: PIN_MESERO_INTENTOS, ventanaMs: QUINCE_MIN_MS },
      ]);
      if (!devolverPin) return res.status(429).json(MSJ_DEMASIADOS);
      const pinOk = await verificarPinMesero(meseroId, req.negocioId, pin);
      if (pinOk) await devolverPin();
      if (!pinOk) {
        // Si es alguien de ESTE negocio pero todavía sin PIN, se dice con
        // claridad (es un problema de configuración, no un intento fallido).
        // Para cualquier otro caso el mensaje es el genérico: un usuario de
        // otro negocio y un PIN equivocado se ven igual desde afuera.
        if (await esMiembroActivoDelNegocio(meseroId, req.negocioId)) {
          const { rows } = await pool.query('SELECT pin_hash FROM usuarios WHERE id = $1', [meseroId]);
          if (rows.length && !rows[0].pin_hash) {
            return res.status(400).json({
              error: 'Ese usuario todavía no tiene PIN. Créaselo en Usuarios o abre la mesa con tu propia sesión.',
              code: 'MESERO_SIN_PIN',
            });
          }
        }
        // Mismo mensaje para PIN incorrecto y para un usuario que no es de
        // este negocio: desde afuera no se distingue qué falló.
        console.warn(`[Restaurante] PIN de mesero rechazado negocio=${req.negocioId} mesa=${mesa}`);
        return res.status(401).json({ error: 'PIN incorrecto', code: 'PIN_INCORRECTO' });
      }
    }
    const cuenta = await abrirMesa(req.negocioId, {
      mesaNumero: mesa, personas,
      meseroUsuarioId: meseroId,
      abiertaPor: req.usuarioId,
    });
    res.status(201).json({ ok: true, cuenta });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

app.get('/api/restaurante/cuentas/:cuentaId', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const cuenta = await obtenerCuenta(req.params.cuentaId, req.negocioId);
    if (!cuenta) return res.status(404).json({ error: 'Cuenta no encontrada' });
    // candado (140): banderas del negocio, última precuenta y si la cuenta
    // sigue igual que en ella. Nunca la firma.
    res.json({ ...cuenta, candado: await estadoCandado(req.negocioId, cuenta.id) });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

app.post('/api/restaurante/cuentas/:cuentaId/items', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    // Dos caminos, misma cuenta:
    //  - item del MENU (producto_id): el servidor resuelve nombre, precio y
    //    modificadores desde la base -- identico a POS, sin implementacion
    //    divergente. El precio que mande el frontend se ignora.
    //  - item libre (producto + precio_unitario): flujo manual de siempre,
    //    para lo que no esta en el menu.
    const crudos = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = [];
    for (const it of crudos) {
      if (it && (it.producto_id !== undefined && it.producto_id !== null && it.producto_id !== '')) {
        const r = await resolverProductoConModificadores(req.negocioId, it.producto_id, it.modificadores);
        const notasLibres = String(it.notas || '').slice(0, 300);
        items.push({
          producto: r.producto.nombre,
          cantidad: it.cantidad,
          persona: it.persona,
          precio_unitario: r.precioUnitario,
          modificadores: r.modificadores.map(m => `${m.grupo}: ${m.opcion}`),
          notas: notasLibres || null,
          reemplaza_item_id: it.reemplaza_item_id || null,
          // Fase 2: referencia al catálogo (agregarItems solo la guarda si
          // la migración 161 ya creó las columnas).
          producto_id: r.producto.id,
          modificadores_det: r.modificadores,
        });
      } else {
        items.push(it);
      }
    }
    const guardados = await agregarItems(req.params.cuentaId, req.negocioId, items, req.usuarioId);
    res.json({ ok: true, items: guardados });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

app.post('/api/restaurante/cuentas/:cuentaId/comanda', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const comanda = await enviarComanda(req.params.cuentaId, req.negocioId, req.usuarioId);
    if (!await impresionRestauranteIncluida(req.negocioId)) {
      return res.json({ok:true,...comanda,impresion:{trabajos:0,duplicados:0,sinRuta:[],avisos:[],error:null,omitida:true}});
    }

    // Xabor Edge PRIMERO: se crean trabajos persistentes, uno por impresora
    // destino según las reglas de routing. Un negocio con estaciones las
    // reparte; uno con una sola impresora de cocina recibe la ronda entera.
    const impresion = await crearTrabajosDeComanda({
      negocioId: req.negocioId, cuentaId: req.params.cuentaId, comanda,
    });
    await entregarTrabajos(impresion.creados);
    const edgeSeHizoCargo = impresion.creados.length + impresion.duplicados.length > 0;

    // Y el camino anterior SOLO si Edge no se hizo cargo. Antes corrían los
    // dos siempre: un negocio con print-agent.js viejo Y Edge configurado
    // sacaba la misma ronda dos veces en la misma cocina.
    //
    // Contrato C8 sobre printRouter -- nunca lanza; si el negocio no tiene
    // impresión configurada, el resultado es 'omitido' y la comanda digital
    // sigue siendo la fuente de verdad.
    if (!edgeSeHizoCargo) {
      await emitirTrabajoImpresion({
        id: `MESA${comanda.mesa}-C${comanda.comanda}`,
        negocioId: req.negocioId,
        canal: 'restaurante',
        tipo_comanda: comanda.tipo,
        mesa: comanda.mesa, personas: comanda.personas, mesero: comanda.mesero,
        // `modificadores` va aparte para que la comanda los imprima como
        // lista; `notas` conserva la mezcla de siempre porque un print-agent
        // viejo solo sabe leer ese campo y quedarse sin modificadores en el
        // papel sería peor. El panel, que recibe los dos, quita la
        // repetición al imprimir (notaSinMods).
        items: comanda.items.map(i => ({ nombre: i.producto, cantidad: i.cantidad, persona: i.persona, precio_unitario: Number(i.precio_unitario), modificadores: Array.isArray(i.modificadores) ? i.modificadores : [], notas: [i.notas, ...(Array.isArray(i.modificadores) ? i.modificadores : [])].filter(Boolean).join(', ') })),
        total: comanda.items.reduce((s, i) => s + i.cantidad * Number(i.precio_unitario), 0),
        cliente: { nombre: `Mesa ${comanda.mesa}` },
        modalidad: 'mesa',
        estado: 'nuevo',
      });
    }

    // La respuesta lleva el aviso, no un error: la ronda YA está guardada y
    // el mesero necesita seguir trabajando. Si falta configurar una
    // impresora, se dice, pero no se le devuelve un fallo.
    res.json({
      ok: true, ...comanda,
      impresion: {
        trabajos: impresion.creados.length,
        duplicados: impresion.duplicados.length,
        sinRuta: impresion.sinRuta,
        avisos: impresion.avisos,
        error: impresion.error,
      },
    });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Cancelar un item exige rol admin y motivo -- queda auditado quién agregó,
// quién canceló y por qué. Si el item ya había salido a cocina, se emite la
// comanda de cancelación (solo ese item).
// Comentario del mesero sobre un platillo pendiente ("sin cebolla", "bien
// cocido"). Lo escribe quien opera la mesa -mismo permiso que agregar items-,
// no solo el admin: cancelar sí es de admin porque destruye, comentar no.
app.patch('/api/restaurante/cuentas/:cuentaId/items/:itemId/notas', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const item = await actualizarNotasItem(req.params.itemId, req.params.cuentaId, req.negocioId, req.body?.notas, req.usuarioId);
    res.json({ ok: true, item });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Corregir la ronda ANTES de mandarla: cantidad y quitar. Lo hace quien
// atiende la mesa, no solo el admin -- deshacer un toque no destruye nada
// porque la cocina todavía no tiene nada. Cancelar (abajo) sigue siendo admin
// porque ahí sí hay comida hecha.
app.patch('/api/restaurante/cuentas/:cuentaId/items/:itemId/cantidad', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const item = await cambiarCantidadItem(req.params.itemId, req.params.cuentaId, req.negocioId, req.body?.cantidad, req.usuarioId,
      { supervisor: await supervisorDelCuerpo(req), sesion: sesionRestaurante(req), identificado: await quienCambiaDelCuerpo(req) });
    res.json({ ok: true, item });
  } catch (e) { responderAccionMesa(req, res, e); }
});

app.delete('/api/restaurante/cuentas/:cuentaId/items/:itemId', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const item = await quitarItemPendiente(req.params.itemId, req.params.cuentaId, req.negocioId, req.usuarioId,
      { supervisor: await supervisorDelCuerpo(req), sesion: sesionRestaurante(req), identificado: await quienCambiaDelCuerpo(req) });
    res.json({ ok: true, item });
  } catch (e) { responderAccionMesa(req, res, e); }
});

// ¿Quitar lo que ya salió a cocina pide clave en este negocio? La pantalla lo
// pregunta al abrir el diálogo; el servidor lo vuelve a decidir al confirmar.
app.get('/api/restaurante/autorizacion', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    res.json({ requierePin: await hayAutorizadores(req.negocioId), motivos: MOTIVOS_CANCELACION });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Quitar o cambiar un platillo (auditoría del 28-sep). Lo PIDE quien atiende
// la mesa, también el mesero desde su tablet; lo AUTORIZA una persona con su
// PIN de autorización (admin o staff). Mientras el negocio no tenga a nadie
// con PIN, solo la sesión de administrador puede quitar, como antes. El
// motivo sale de una lista. Si el platillo ya estaba en cocina, el aviso sale
// por Edge en la impresora donde salió.
app.post('/api/restaurante/cuentas/:cuentaId/items/:itemId/cancelar', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const motivo = resolverMotivo(req.body || {});
    let autoriza;
    // Autorizado a distancia por un administrador: vale como su clave (el
    // servicio la valida contra este platillo y esta cantidad, y la gasta).
    const remota = req.body?.autorizacion_id ? await supervisorDelCuerpo(req) : null;
    if (remota) {
      autoriza = remota;
    } else if (await hayAutorizadores(req.negocioId)) {
      autoriza = await verificarPinAutorizacion(req.negocioId, req.body?.pin, `${req.usuarioId || 'sin-usuario'}:${req.ip}`);
    } else {
      if (req.rol !== 'admin') {
        return manejarErrorRestaurante(res, Object.assign(
          new Error('Para quitar esto hace falta un administrador: registra una clave de autorización en Configuración › Usuarios.'),
          { code: 'SIN_AUTORIZACION' }));
      }
      autoriza = { id: req.usuarioId || null, nombre: null, rol: 'admin' };
    }
    // Candado (140): si el platillo salió en una precuenta impresa, solo vale
    // la clave de un administrador; la de staff se rechaza con CANDADO_PRECUENTA.
    const item = await cancelarItem(req.params.itemId, req.params.cuentaId, req.negocioId, req.usuarioId, motivo.texto,
      { motivoCodigo: motivo.codigo, autorizadoPor: autoriza.id, cantidad: req.body?.cantidad,
        supervisor: autoriza.rol === 'admin' ? autoriza : null, sesion: sesionRestaurante(req),
        identificado: await quienCambiaDelCuerpo(req) });
    let impresion = { trabajos: 0, sinRuta: [], avisos: [] };
    if (item.ya_enviado) {
      const leyenda = [item.persona ? `Orden ${item.persona.numero}` : null, motivo.texto, item.comanda_num ? `Ronda ${item.comanda_num}` : null,
        item.mesero ? `Mesero ${item.mesero}` : null, autoriza.nombre ? `Autorizó ${autoriza.nombre}` : null].filter(Boolean).join(' · ');
      const r = await crearTrabajosDeCancelacion({
        negocioId: req.negocioId, cuentaId: req.params.cuentaId, eventoId: item.eventoId,
        cancelacion: { mesa: item.mesa, items: [{ producto: item.producto, cantidad: item.cantidad, persona: item.persona, modificadores: item.modificadores }], motivo: leyenda },
      });
      await entregarTrabajos(r.creados);
      impresion = { trabajos: r.creados.length + r.duplicados.length, sinRuta: r.sinRuta, avisos: r.avisos };
      // Un negocio sin Edge conserva el camino de impresión de antes.
      if (!impresion.trabajos) {
        await emitirTrabajoImpresion({
          id: `CANCEL-${String(item.id).slice(0, 8)}`,
          negocioId: req.negocioId,
          canal: 'restaurante',
          tipo_comanda: 'cancelacion',
          items: [{ nombre: `CANCELADO: ${item.producto}`, cantidad: item.cantidad, persona: item.persona, precio_unitario: 0, notas: leyenda }],
          total: 0, cliente: { nombre: 'Cocina' }, modalidad: 'mesa', estado: 'nuevo',
        });
      }
    }
    console.log(`[Restaurante] platillo_quitado negocio=${req.negocioId} cuenta=${req.params.cuentaId} item=${item.id} motivo=${motivo.codigo} pidio=${req.usuarioId || '-'} autorizo=${autoriza.id || '-'} cocina=${impresion.trabajos}`);
    res.json({ ok: true, item, impresion });
  } catch (e) { responderAccionMesa(req, res, e); }
});

// Lo que se quitó de las cuentas en un día: cuánto, por qué y con la clave de
// quién. Solo el administrador.
app.get('/api/restaurante/cancelaciones', requireAdminSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const tz = await zonaHorariaNegocio(req.negocioId);
    const fecha = esFechaValida(req.query.fecha) ? req.query.fecha : fechaOperativaHoy(tz);
    const { inicio, fin } = rangoUtcDeFecha(fecha, tz);
    res.json({ fecha, ...(await reporteCancelaciones(req.negocioId, inicio.toISOString(), fin.toISOString())) });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Bitácora de cambios tras la precuenta (175): por cuenta, lo que decía cada
// precuenta, lo que cambió después, quién (y con qué sesión) y si se cerró
// por menos. Solo el administrador. El día de hoy incluye además las cuentas
// abiertas con precuenta (las que siguen sin cerrarse), para verlo en vivo.
app.get('/api/restaurante/bitacora-precuenta', requireAdminSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const tz = await zonaHorariaNegocio(req.negocioId);
    const hoy = fechaOperativaHoy(tz);
    const fecha = esFechaValida(req.query.fecha) ? req.query.fecha : hoy;
    const { inicio, fin } = rangoUtcDeFecha(fecha, tz);
    const r = await reporteBitacoraPrecuenta(req.negocioId, inicio.toISOString(), fin.toISOString(), { incluirAbiertas: fecha === hoy });
    res.json({ fecha, hoy, timezone: tz, generado: new Date().toISOString(), ...r });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Dólares en Mesas (126): la caja de Restaurante lee lo vigente para pintar
// la opción y calcular el cambio. Igual que /api/pos/dolares, pero para el
// módulo de Restaurante (un negocio puede tener mesas sin POS). El cobro lo
// vuelve a validar el servidor.
app.get('/api/restaurante/dolares', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const cfg = await configDolares(req.negocioId);
    res.json({ activo: cfg.activo, tipo_cambio: cfg.tipo_cambio, actualizado_at: cfg.actualizado_at, usd_max: USD_MAX_POR_COBRO });
  } catch (e) {
    console.error('[GET /api/restaurante/dolares] Error:', e.message);
    res.json({ activo: false, tipo_cambio: null, actualizado_at: null, usd_max: USD_MAX_POR_COBRO });
  }
});

app.post('/api/restaurante/cuentas/:cuentaId/pagos', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const cobra = await quienCobra(req);
    const r = await registrarPago(req.params.cuentaId, req.negocioId, req.body || {}, req.usuarioId, { cobradoPor: cobra });
    res.json({ ok: true, ...r });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// ─── División de cuenta por consumo real (083) ──────────────────────────────
// Estado para la pantalla: renglones con lo cobrado y lo pendiente, cobros,
// si la selección por producto sigue abierta y las partes iguales del
// remanente. Solo lectura: el mesero también puede verlo.
app.get('/api/restaurante/cuentas/:cuentaId/division', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const partes = req.query.partes ? parseInt(req.query.partes, 10) : null;
    res.json(await estadoDivision(req.params.cuentaId, req.negocioId, { partes }));
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Cobrar el consumo de UNA persona: la selección de renglones (o 'resto') la
// valora el servidor en centavos con el descuento prorrateado y bajo el lock
// de la cuenta; los pagos deben sumar exactamente eso. Caja o admin.
app.post('/api/restaurante/cuentas/:cuentaId/cobros-consumo', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const cobra = await quienCobra(req);
    const r = await cobrarConsumo(req.params.cuentaId, req.negocioId, req.body || {}, req.usuarioId, { cobradoPor: cobra });
    res.status(r.repetido ? 200 : 201).json({ ok: true, ...r });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Cobrar una parte igual del remanente. La primera formaliza la división y
// cierra la selección por producto.
app.post('/api/restaurante/cuentas/:cuentaId/cobros-partes', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const cobra = await quienCobra(req);
    const r = await cobrarParteIgual(req.params.cuentaId, req.negocioId, req.body || {}, req.usuarioId, { cobradoPor: cobra });
    res.status(r.repetido ? 200 : 201).json({ ok: true, ...r });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Reverso de un cobro (admin, motivo obligatorio): libera sus porciones sin
// borrar nada; queda quién revirtió, cuándo y por qué.
app.post('/api/restaurante/cuentas/:cuentaId/cobros/:cobroId/revertir', requireAdminSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    res.json(await revertirCobro(req.params.cuentaId, req.negocioId, req.params.cobroId,
      { usuarioId: req.usuarioId, motivo: req.body?.motivo, identificado: await quienCambiaDelCuerpo(req) }));
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// División en partes iguales -- cálculo de solo lectura (los cobros reales
// se registran uno a uno con /pagos, cada quien con su método).
app.get('/api/restaurante/cuentas/:cuentaId/dividir', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const cuenta = await obtenerCuenta(req.params.cuentaId, req.negocioId);
    if (!cuenta) return res.status(404).json({ error: 'Cuenta no encontrada' });
    const partes = dividirEnPartesIguales(cuenta.saldo, req.query.partes || cuenta.personas);
    res.json({ saldo: cuenta.saldo, partes });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Precuentas de la cuenta dividida (15-oct-2026): la de una selección (lo que
// consumió una persona) o una por cada «Orden N» capturada. Cada papel dice
// el mismo importe que cobraría la caja con esa selección. Mismo destino que
// la precuenta: Caja/Ticket por Edge o, sin ella, el navegador; nunca cocina.
// No cobra, no reserva ni cierra nada.
app.post('/api/restaurante/cuentas/:cuentaId/precuenta-division', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    // Una identidad por intención, como la precuenta: un retry HTTP no saca
    // dos juegos de papeles; otro toque deliberado sí.
    const solicitudCruda = String(req.body?.solicitudId || '').trim();
    const solicitudId = /^[A-Za-z0-9._:-]{8,120}$/.test(solicitudCruda) ? solicitudCruda : randomUUID();
    const negocioNombre = await obtenerNombreNegocio(req.negocioId).catch(() => null);
    const precuentas = await precuentasDeDivision(req.params.cuentaId, req.negocioId, {
      modo: req.body?.modo, seleccion: req.body?.seleccion, etiqueta: req.body?.etiqueta, negocio: negocioNombre,
    });
    // Cada papel queda registrado (140) con su propio número y folio.
    const registros = await registrarPrecuentas(req.params.cuentaId, req.negocioId, {
      solicitudId, tipo: 'division', usuarioId: req.usuarioId,
      documentos: precuentas.map(p => ({ subtotal: p.subtotal, descuento: p.descuento, total: p.total, pagado: p.pagado })),
    });
    for (const [i, p] of precuentas.entries()) {
      p.folio = registros[i].folio;
      p.precuentaNumero = registros[i].numero;
      p.emitidoAt = registros[i].emitidoAt;
    }

    if (!await impresionRestauranteIncluida(req.negocioId)) {
      return res.json({ok:true,destino:'navegador',precuentas,avisos:[],impresionOmitida:true});
    }
    let creados = 0, duplicados = 0, sinTrabajos = 0;
    const avisos = new Set();
    for (const [i, payload] of precuentas.entries()) {
      const impresion = await crearTrabajosDeDocumento({
        negocioId: req.negocioId,
        documento: 'cuenta',
        origenTipo: 'restaurante_precuenta_division',
        origenId: `${req.params.cuentaId}:${solicitudId}:${i + 1}`,
        payload,
      });
      await entregarTrabajos(impresion.creados);
      creados += impresion.creados.length;
      duplicados += impresion.duplicados.length;
      if (!impresion.creados.length && !impresion.duplicados.length) sinTrabajos++;
      for (const a of impresion.avisos) avisos.add(a);
    }

    if (creados + duplicados === 0) {
      // Sin Caja/Ticket: el panel las imprime por el navegador/Windows con
      // exactamente los mismos datos.
      return res.json({ ok: true, destino: 'navegador', precuentas, avisos: [...avisos] });
    }
    if (sinTrabajos) avisos.add(`${sinTrabajos} de ${precuentas.length} precuentas no se pudieron enviar a Caja`);
    res.json({
      ok: true, destino: 'edge', documentos: precuentas.length, enviados: precuentas.length - sinTrabajos,
      creados, duplicados, avisos: [...avisos],
    });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Precuenta: imprime la cuenta ABIERTA sin cobrar ni cerrar. Usa el mismo
// documento 'cuenta' del ticket final, por lo que solo puede ir a una
// impresora configurada como Caja / Ticket. Nunca hereda rutas de cocina.
app.post('/api/restaurante/cuentas/:cuentaId/precuenta', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const cuenta = await obtenerCuenta(req.params.cuentaId, req.negocioId);
    if (!cuenta) return res.status(404).json({ error: 'Cuenta no encontrada', code: 'CUENTA_NO_ENCONTRADA' });
    if (cuenta.estado !== 'abierta') {
      return res.status(409).json({ error: 'La cuenta ya no está abierta', code: 'CUENTA_NO_ABIERTA' });
    }

    // El cliente manda una identidad por intención para que un retry HTTP no
    // saque dos papeles. Cada toque deliberado genera otra solicitudId y sí
    // puede imprimir otra precuenta.
    const solicitudCruda = String(req.body?.solicitudId || '').trim();
    const solicitudId = /^[A-Za-z0-9._:-]{8,120}$/.test(solicitudCruda)
      ? solicitudCruda
      : randomUUID();
    const negocioNombre = await obtenerNombreNegocio(req.negocioId).catch(() => null);

    const payloadPrecuenta = {
      precuenta: true,
      leyenda: 'NO ES COMPROBANTE DE PAGO',
      negocio: negocioNombre || null,
      mesa: cuenta.mesa,
      personas: cuenta.personas,
      mesero: cuenta.mesero?.nombre || null,
      items: (cuenta.items || []).filter(i => i.estado !== 'cancelado').map(i => ({
        producto: i.producto,
        cantidad: i.cantidad,
        precioUnitario: Number(i.precio_unitario),
        modificadores: Array.isArray(i.modificadores) ? i.modificadores : [],
        notas: i.notas || null,
      })),
      // Subtotal = consumo; total = subtotal - descuento de la cuenta (082).
      // El motivo viaja también como `promocion`, que es el rótulo que el
      // renderer del Edge ya imprimía junto al descuento.
      subtotal: cuenta.subtotal,
      descuento: cuenta.descuento?.monto || 0,
      descuentoMotivo: cuenta.descuento?.motivo || null,
      promocion: cuenta.descuento?.motivo || null,
      pagado: cuenta.pagado,
      saldo: cuenta.saldo,
      propina: cuenta.propinas,
      total: cuenta.total,
      pagos: (cuenta.pagos || []).map(p => ({
        metodo: p.metodo,
        monto: Number(p.monto),
        propina: Number(p.propina || 0),
      })),
    };
    // Registro de la precuenta (140), SIEMPRE y antes del papel: número dentro
    // de la cuenta, importes y firma del consumo que se imprime. El folio
    // PC-XXXXXXXX-N comparte las 8 letras con la venta RM-XXXXXXXX-n del
    // cierre. Un reintento con la misma solicitudId devuelve la misma.
    const [registro] = await registrarPrecuentas(cuenta.id, req.negocioId, {
      solicitudId, tipo: 'completa', usuarioId: req.usuarioId,
      firmaEsperada: firmaDeConsumo(cuenta.items, cuenta.descuento?.monto || 0),
      documentos: [{ subtotal: cuenta.subtotal, descuento: cuenta.descuento?.monto || 0, total: cuenta.total, pagado: cuenta.pagado }],
    });
    payloadPrecuenta.folio = registro.folio;
    payloadPrecuenta.precuentaNumero = registro.numero;
    payloadPrecuenta.emitidoAt = registro.emitidoAt;
    if (!await impresionRestauranteIncluida(req.negocioId)) {
      return res.json({ok:true,destino:'navegador',precuenta:payloadPrecuenta,
        registro:{folio:registro.folio,numero:registro.numero},avisos:[],impresionOmitida:true});
    }
    const impresion = await crearTrabajosDeDocumento({
      negocioId: req.negocioId,
      documento: 'cuenta',
      origenTipo: 'restaurante_precuenta',
      origenId: `${cuenta.id}:${solicitudId}`,
      payload: payloadPrecuenta,
    });
    await entregarTrabajos(impresion.creados);

    const totalTrabajos = impresion.creados.length + impresion.duplicados.length;
    if (!totalTrabajos) {
      // Sin Caja/Ticket no se pierde la acción: el panel abre el diálogo de
      // impresión del navegador/Windows con exactamente el mismo snapshot.
      // No se elige otra impresora Edge (en especial, nunca Cocina).
      return res.json({
        ok: true,
        destino: 'navegador',
        precuenta: payloadPrecuenta,
        registro: { folio: registro.folio, numero: registro.numero },
        avisos: impresion.avisos,
      });
    }

    res.json({
      ok: true,
      destino: 'edge',
      registro: { folio: registro.folio, numero: registro.numero },
      creados: impresion.creados.length,
      duplicados: impresion.duplicados.length,
      avisos: impresion.avisos,
    });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Ticket PAGADO de una cuenta cerrada. Por Edge si el negocio tiene una
// impresora de Caja/Ticket (documento 'cuenta': destinosDeDocumento nunca
// hereda las reglas de categoría, así que jamás llega a cocina) y, si no,
// devuelve el snapshot para que el navegador de la caja lo imprima por
// Windows. Nunca los dos. Nunca lanza: si el papel falla, el cobro ya quedó
// hecho y se reimprime desde /ticket sin volver a cerrar.
//
// Antes el ticket iba por el camino legado (`emitirTrabajoImpresion`,
// tipo 'cuenta_final'): un aviso al panel de comandas que solo imprimía si ESE
// panel estaba abierto en un navegador. La caja cierra desde Restaurante, y
// ahí nunca salía nada.
async function impresionRestauranteIncluida(negocioId) {
  if (MODULO_ESTADOS_DISPONIBLES_API.includes(await obtenerEstadoModulo(negocioId,'impresion'))) return true;
  try {
    const {rows}=await pool.query('SELECT 1 FROM solicitudes_registro_basico WHERE negocio_id=$1 AND used_at IS NOT NULL',[negocioId]);
    return rows.length===0;
  } catch(e) {
    if(e.code==='42P01'){
      const {rows:[r]}=await pool.query("SELECT to_regclass('public.solicitudes_registro_basico') AS t");
      if(r?.t===null)return true;
    }
    throw e;
  }
}
async function imprimirTicketPagado(negocioId, cuentaId, { origenTipo, origenId, reimpresion = false, numero = null }) {
  try {
    if (!await impresionRestauranteIncluida(negocioId)) return {destino:'ninguno',avisos:[],omitida:true};
    const cuenta = await obtenerCuenta(cuentaId, negocioId);
    if (!cuenta || !cuenta.ventaFolio) return { destino: 'ninguno', avisos: ['la cuenta no tiene venta contabilizada'] };
    const negocioNombre = await obtenerNombreNegocio(negocioId).catch(() => null);
    // La liga se prepara ANTES de congelar el ticket para que el mismo QR
    // llegue a Edge y al fallback del navegador. Si Facturapi o la URL
    // pública no están disponibles, el cobro y el papel siguen adelante.
    const autofactura = await prepararAutofacturaParaTicket(negocioId, cuenta.ventaFolio, 'restaurante');
    const ticket = construirTicketCuenta(cuenta, {
      negocio: negocioNombre, reimpresion, numero,
      autofacturaUrl: autofactura?.url || null, autofacturaQr: autofactura?.qr || null,
    });
    const impresion = await crearTrabajosDeDocumento({
      negocioId, documento: 'cuenta', origenTipo, origenId, payload: ticket,
    });
    await entregarTrabajos(impresion.creados);
    if (impresion.creados.length + impresion.duplicados.length > 0) {
      return { destino: 'edge', creados: impresion.creados.length, duplicados: impresion.duplicados.length, avisos: impresion.avisos };
    }
    return { destino: 'navegador', ticket, avisos: impresion.avisos };
  } catch (e) {
    console.error(`[Restaurante] no se pudo imprimir el ticket de la cuenta ${cuentaId}: ${e.message}`);
    return { destino: 'ninguno', avisos: [e.message] };
  }
}

app.post('/api/restaurante/cuentas/:cuentaId/cerrar', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    // Sin consumo no hay venta que cerrar: la pantalla ofrece «Liberar mesa».
    const cobra = await quienCobra(req);
    const r = await cerrarCuenta(req.params.cuentaId, req.negocioId, req.usuarioId, {
      exigirConsumo: true, supervisor: await supervisorDelCuerpo(req), sesion: sesionRestaurante(req), cobradoPor: cobra,
    });
    // Ticket PAGADO: UNA sola vez, solo cuando este request fue el que cerró
    // (un reintento idempotente responde yaCerrada y NO reimprime: para eso
    // está /ticket). Nunca reimprime comandas de cocina.
    let impresion = null;
    if (!r.yaCerrada) {
      impresion = await imprimirTicketPagado(req.negocioId, req.params.cuentaId, {
        origenTipo: 'restaurante_cuenta', origenId: String(r.ventaFolio),
      });
    }
    // La venta ya quedó cerrada antes de hablar con el proveedor. Facturación
    // es una consecuencia recuperable: si falta configuración o Facturapi no
    // responde, jamás se revierte ni se duplica el cobro del restaurante.
    let facturacion = null;
    if (!r.yaCerrada) {
      try {
        const cfg = await obtenerConfiguracionFacturacion(req.negocioId);
        if (cfg.autoemitir_recibo) {
          const recibo = await asegurarReciboPedido(req.negocioId, r.ventaFolio);
          let portal = null;
          try { portal = await crearOObtenerAutofactura(req.negocioId, r.ventaFolio); }
          catch (e) { console.warn(`[Autofactura] liga nativa ${r.ventaFolio}: ${e.codigo || e.message}`); }
          facturacion = {
            estado: recibo.estado, url: portal?.url || recibo.url_autofactura,
            clave: recibo.clave, expiresAt: recibo.expires_at,
            url_xabor: portal?.url || null, portal_expires_at: portal?.expiresAt || null,
          };
        }
      } catch (e) {
        facturacion = { estado: 'pendiente_configuracion', codigo: e.codigo || 'FACTURACION_NO_DISPONIBLE' };
        console.warn(`[Facturacion] recibo posterior a cierre ${r.ventaFolio}: ${e.codigo || e.message}`);
      }
    }
    res.json({ ...r, impresion, facturacion });
  } catch (e) { responderAccionMesa(req, res, e); }
});

// Liberar una mesa sin consumo (auditoría del 28-sep): la cuenta queda
// cancelada con motivo y quién, y NO se registra una venta de $0. Mismos
// permisos que cerrar: quien cobra (admin o staff), no el mesero.
app.post('/api/restaurante/cuentas/:cuentaId/liberar', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    // Campo por campo: `identificado` lo pone la verificación del PIN, nunca el cuerpo.
    const r = await liberarCuenta(req.params.cuentaId, req.negocioId, req.usuarioId, {
      motivo_codigo: req.body?.motivo_codigo, motivo: req.body?.motivo, identificado: await quienCambiaDelCuerpo(req),
    });
    console.log(`[Restaurante] mesa_liberada negocio=${req.negocioId} cuenta=${r.cuentaId} mesa=${r.mesa} motivo=${req.body?.motivo_codigo} usuario=${req.usuarioId || '-'}`);
    res.json(r);
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Reimprimir el ticket pagado: no cierra, no cobra ni registra nada más que
// el número de reimpresión. Cada reimpresión es un trabajo NUEVO en Edge
// (clave folio#n, marcado REIMPRESION) o un nuevo diálogo en el navegador.
app.post('/api/restaurante/cuentas/:cuentaId/ticket', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const { numero, ventaFolio } = await registrarImpresionTicket(req.params.cuentaId, req.negocioId);
    const impresion = await imprimirTicketPagado(req.negocioId, req.params.cuentaId, {
      origenTipo: 'restaurante_cuenta_reimpresion', origenId: `${ventaFolio}#${numero}`, reimpresion: true, numero,
    });
    res.json({ ok: true, ventaFolio, numero, impresion });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Descuento de la cuenta: caja o admin (el mesero no cobra: requireAuthSeguro
// rechaza la sesión de estación). Misma autorización que el POS; el motivo,
// quién y cuándo quedan en la cuenta y viajan a la venta.
app.post('/api/restaurante/cuentas/:cuentaId/descuento', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const r = await aplicarDescuentoCuenta(req.params.cuentaId, req.negocioId, req.body || {},
      { usuarioId: req.usuarioId, rol: req.rol, supervisor: await supervisorDelCuerpo(req), identificado: await quienCambiaDelCuerpo(req) });
    res.json({ ok: true, ...r });
  } catch (e) { responderAccionMesa(req, res, e); }
});
app.delete('/api/restaurante/cuentas/:cuentaId/descuento', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try { res.json(await quitarDescuentoCuenta(req.params.cuentaId, req.negocioId, { usuarioId: req.usuarioId })); }
  catch (e) { manejarErrorRestaurante(res, e); }
});

// ─── Autorización a distancia (140) ─────────────────────────────────────────
// El celular del supervisor: la lista y la respuesta son SOLO de
// administrador (requireAdminSeguro), y autorizar pide además su propia clave.
app.get('/api/restaurante/autorizaciones', requireAdminSeguro, requireModulo('restaurante'), async (req, res) => {
  try { res.json(await listarAutorizacionesRemotas(req.negocioId)); }
  catch (e) { manejarErrorRestaurante(res, e); }
});
app.post('/api/restaurante/autorizaciones/:id/resolver', requireAdminSeguro, requireModulo('restaurante'), async (req, res) => {
  try {
    const a = await resolverAutorizacionRemota({
      negocioId: req.negocioId, id: req.params.id, decision: req.body?.decision, usuarioId: req.usuarioId || null,
      clave: req.body?.clave, claveIntentos: `remota:${req.usuarioId || 'sin-usuario'}:${req.ip}`,
    });
    broadcastNegocio(req.negocioId, { tipo: 'autorizacion_remota', id: a.id, cuentaId: a.cuentaId, estado: a.estado });
    console.log(`[Restaurante] autorizacion_remota negocio=${req.negocioId} id=${a.id} estado=${a.estado} por=${req.usuarioId || '-'}`);
    res.json({ ok: true, autorizacion: a });
  } catch (e) { manejarErrorRestaurante(res, e); }
});
// La caja que espera pregunta en qué va su solicitud (también el mesero de
// tablet: quitar o rebajar lo pendiente lo pide quien atiende la mesa).
app.get('/api/restaurante/autorizaciones/:id', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try {
    const a = await estadoAutorizacionRemota(req.negocioId, req.params.id);
    res.json({ autorizacion: { id: a.id, cuentaId: a.cuentaId, estado: a.estado, resueltaPorNombre: a.resueltaPorNombre, segundosRestantes: a.segundosRestantes } });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

app.post('/api/restaurante/cuentas/:cuentaId/mover', requireOperacionRestaurante, requireModulo('restaurante'), async (req, res) => {
  try { res.json({ ok: true, cuenta: await moverMesa(req.params.cuentaId, req.negocioId, req.body?.mesa, { usuarioId: req.usuarioId }) }); }
  catch (e) { manejarErrorRestaurante(res, e); }
});

app.post('/api/restaurante/cuentas/:cuentaId/reabrir', requireAdminSeguro, requireModulo('restaurante'), async (req, res) => {
  try { res.json({ ok: true, cuenta: await reabrirCuenta(req.params.cuentaId, req.negocioId, { usuarioId: req.usuarioId }) }); }
  catch (e) { manejarErrorRestaurante(res, e); }
});

// ─── Xabor Edge: administración de impresión ────────────────────────────────
//
// Todo lo de aquí exige sesión de administrador del negocio y toma el
// negocioId de la SESIÓN, nunca del cuerpo del request: un administrador de
// un restaurante no puede tocar las impresoras de otro aunque conozca sus
// uuid. Cada servicio vuelve a comprobar la pertenencia por su cuenta.
function manejarErrorImpresion(res, e) {
  const mapa = {
    TENANT_CONTEXT_REQUIRED: 401,
    TERMINAL_NO_ENCONTRADA: 404,
    IMPRESORA_NO_ENCONTRADA: 404,
    RUTA_NO_ENCONTRADA: 404,
    TRABAJO_NO_ENCONTRADO: 404,
    PEDIDO_NO_ENCONTRADO: 404,
    PAGO_PENDIENTE: 409,
    PEDIDO_CANCELADO: 409,
    SUCURSAL_NO_ENCONTRADA: 409,
    NOMBRE_DUPLICADO: 409,
    RUTA_DUPLICADA: 409,
    IMPRESORA_INACTIVA: 409,
    EDGE_NO_ENCONTRADO: 404,
    EQUIPO_CONECTADO: 409,
    TRABAJO_NO_PERSISTIDO: 500,
  };
  const status = mapa[e.code] || 400;
  if (status >= 500) console.error(`[Impresion] ${e.code}: ${e.message}`);
  res.status(status).json({ error: e.message, code: e.code || null });
}

// ── Dispositivos Edge y su credencial ──
// ─── Config → Impresoras (self-service del negocio) ─────────────────────────
//
// Mismo guardia que el resto de /api/impresion: requireAdminSeguro resuelve el
// negocio desde la SESIÓN. Ningún endpoint de aquí lee negocio_id del cuerpo,
// de la query ni de la URL -- por eso un admin de Carnitas no puede nombrar
// una terminal de Mapolato ni aunque conozca su uuid: la validación no compara
// contra lo que mandó, compara contra lo que su sesión dice que es.

// Las rutas heredadas conservaron impresión y reparto dentro del POS.
// Las altas públicas nuevas necesitan contratar esos módulos por separado.
app.use('/api/impresion', requireAdminSeguro, requireModuloEnAltasPublicas('impresion'));
app.use('/api/admin/repartidores', requireAdminSeguro, requireModuloEnAltasPublicas('repartidores'));
app.use('/api/admin/bot-simulador', requireAdminSeguro, requireModuloEnAltasPublicas('whatsapp'));
app.use('/api/admin/bot-whatsapp', requireAdminSeguro, requireModuloEnAltasPublicas('whatsapp'));

app.get('/api/impresion/self-service', requireAdminSeguro, async (req, res) => {
  try {
    res.json(await estadoImpresorasNegocio(req.negocioId, {
      pedirImpresoras: pedirImpresorasATerminal,
      // La versión que el Edge dijo al conectarse (ws.versionEdge, desde la 1.2.0).
      versionDeTerminal: (terminalId) => socketDeTerminal(terminalId)?.versionEdge ?? null,
    }));
  } catch (e) {
    console.error('[Impresion] self-service estado:', e.message);
    res.status(500).json({ error: 'No pudimos leer la configuración de tus impresoras' });
  }
});

app.post('/api/impresion/self-service/asignar', requireAdminSeguro, async (req, res) => {
  // `destinos` (array) = multidestino; `destino` (string) sigue aceptado.
  // `papel` ('58' | '80' | '80-completo') es la forma nueva; `anchoMm` sigue aceptado.
  const { terminalId, nombreWindows, destino, destinos, anchoMm, papel } = req.body || {};
  try {
    const r = await asignarImpresora(req.negocioId, { terminalId, nombreWindows, destino, destinos, anchoMm, papel });
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json(r);
  } catch (e) {
    console.error('[Impresion] self-service asignar:', e.message);
    res.status(500).json({ error: 'No pudimos guardar la configuración de la impresora' });
  }
});

// Apaga sin borrar: la impresora puede estar simplemente desconectada hoy y
// el negocio no debería perder su asignación por eso.
app.post('/api/impresion/self-service/impresoras/:id/desactivar', requireAdminSeguro, async (req, res) => {
  try {
    const r = await desactivarImpresora(req.negocioId, req.params.id);
    if (!r.ok) return res.status(404).json({ error: r.error });
    res.json(r);
  } catch (e) {
    manejarErrorImpresion(res, e);
  }
});

// Prueba física ANTES de asignar destino. Con dos impresoras del mismo
// modelo ("POS58 Printer" y "POS58 Printer (Copy 1)"), la única forma
// honesta de saber cuál es cuál es imprimir y ver cuál soltó papel -- y eso
// tiene que poder hacerse ANTES de decidir Cocina/Caja, no después. Registra
// la impresora sin destino (upsert idempotente) y le manda la página de
// prueba.
app.post('/api/impresion/self-service/probar', requireAdminSeguro, async (req, res) => {
  const { terminalId, nombreWindows, anchoMm } = req.body || {};
  try {
    // anchoMm pasa tal cual (puede venir vacío): la prueba NUNCA fuerza un
    // ancho -- con `|| 58` cada "imprimir prueba" reseteaba a 58 mm una
    // impresora ya configurada en 80 (el panel no manda ancho al probar).
    const reg = await registrarImpresoraParaPrueba(req.negocioId, { terminalId, nombreWindows, anchoMm: anchoMm ?? null });
    if (!reg.ok) return res.status(400).json({ error: reg.error });
    const trabajo = await crearTrabajoDePrueba(req.negocioId, reg.impresoraId, { solicitadoPor: req.usuarioId });
    await entregarTrabajos([trabajo]);
    res.status(201).json({ ok: true, impresoraId: reg.impresoraId });
  } catch (e) {
    console.error('[Impresion] self-service probar:', e.message);
    res.status(500).json({ error: 'No pudimos enviar la prueba a esa impresora' });
  }
});

// "No usar": quita el destino y desactiva, identificando la impresora por el
// nombre de Windows que el dueño ve -- nunca por un id interno.
app.post('/api/impresion/self-service/quitar', requireAdminSeguro, async (req, res) => {
  const { terminalId, nombreWindows } = req.body || {};
  try {
    const r = await quitarImpresora(req.negocioId, { terminalId, nombreWindows });
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json(r);
  } catch (e) {
    console.error('[Impresion] self-service quitar:', e.message);
    res.status(500).json({ error: 'No pudimos quitar esa impresora' });
  }
});

// De dónde se descarga el instalador de Xabor Edge. La URL vive en una
// variable de entorno (no en el repo: el binario pesa ~30 MB y se publica
// aparte). Si no está configurada, el panel lo dice con honestidad en vez de
// mostrar un botón muerto.
app.get('/api/impresion/self-service/descarga', requireAdminSeguro, (req, res) => {
  const url = (process.env.XABOR_EDGE_SETUP_URL || '').trim();
  res.json({ disponible: Boolean(url), url: url || null });
});

app.get('/api/impresion/edges', requireAdminSeguro, async (req, res) => {
  try { res.json({ edges: await listarEdges(req.negocioId) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

app.post('/api/impresion/edges', requireAdminSeguro, async (req, res) => {
  try { res.status(201).json({ ok: true, edge: await crearEdge(req.negocioId, req.body || {}) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

// Devuelve el código EN CLARO una sola vez. No se guarda: si se pierde, se
// genera otro. Se responde con no-store para que ningún proxy lo cachee.
app.post('/api/impresion/edges/:id/emparejar', requireAdminSeguro, async (req, res) => {
  try {
    const r = await generarEmparejamiento(req.negocioId, req.params.id, { usuarioId: req.usuarioId });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ ok: true, ...r });
  } catch (e) { manejarErrorImpresion(res, e); }
});

app.post('/api/impresion/edges/:id/revocar', requireAdminSeguro, async (req, res) => {
  try {
    const r = await revocarCredencial(req.negocioId, req.params.id);
    // Fase 1, bloque 2: revocar ya no espera a que el Edge se reconecte. La
    // credencial ya no existe; la conexión abierta se corta aquí.
    desconectarTerminal(req.params.id, 'credencial revocada');
    res.json(r);
  }
  catch (e) { manejarErrorImpresion(res, e); }
});

// «Olvidar este equipo»: primero lo que se perdería (para confirmarlo con
// todo a la vista), después el olvido. Ver src/services/equiposImpresion.js.
// Un equipo con el WebSocket abierto no se olvida: está imprimiendo.
const equipoConectado = (terminalId) => socketDeTerminal(terminalId) !== null;
app.get('/api/impresion/edges/:id/olvido', requireAdminSeguro, async (req, res) => {
  try { res.json(await resumenParaOlvidar(req.negocioId, req.params.id, { estaConectado: equipoConectado })); }
  catch (e) { manejarErrorImpresion(res, e); }
});

app.post('/api/impresion/edges/:id/olvidar', requireAdminSeguro, async (req, res) => {
  try {
    const actor = req.esSoporte ? { superadminId: req.usuarioId } : { actorUsuarioId: req.usuarioId };
    const r = await olvidarEquipo(req.negocioId, req.params.id, { estaConectado: equipoConectado, actor });
    invalidarCacheImpresoras(req.params.id);
    console.log(`[Impresion] equipo olvidado negocio=${req.negocioId} terminal=${req.params.id} trabajosCancelados=${r.trabajosCancelados} rutasQuitadas=${r.rutasQuitadas}`);
    res.json(r);
  } catch (e) { manejarErrorImpresion(res, e); }
});

// PÚBLICO por necesidad: el Edge todavía no tiene credencial cuando llama
// aquí -- eso es justo lo que viene a obtener. Lo que lo protege es el
// código: de un solo uso, con caducidad de minutos, buscado por hash y
// canjeado de forma atómica. Con límite de intentos por IP para que nadie
// pruebe códigos a lo bruto.
app.post('/api/edge/emparejar', rateLimitMiddleware(req => `edge-emparejar:${req.ip}`, 10, 15 * 60 * 1000), async (req, res) => {
  try {
    const r = await canjearEmparejamiento(req.body?.codigo || '');
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ ok: true, ...r });
  } catch (e) {
    // Un solo mensaje para todos los motivos: no se revela si el código
    // existía, si ya se usó o si venció.
    console.warn(`[Edge] emparejamiento rechazado (${e.code || 'ERROR'})`);
    res.status(400).json({ error: 'Código de emparejamiento inválido o vencido' });
  }
});

app.get('/api/impresion/impresoras', requireAdminSeguro, async (req, res) => {
  try { res.json({ impresoras: await listarImpresoras(req.negocioId) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

app.post('/api/impresion/impresoras', requireAdminSeguro, async (req, res) => {
  try { res.status(201).json({ ok: true, impresora: await crearImpresora(req.negocioId, req.body || {}) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

// Paquetes firmados de la actualización automática de Xabor Edge. Sin sesión:
// son el código de edge/, ya público. Ver src/printing/actualizacionesEdge.js.
app.use('/edge/actualizaciones', rutasActualizacionesEdge);

// Diseño del papel (Configuración → «Diseño de ticket y comanda»): leer,
// guardar validado y vista previa. Ver src/printing/formato/rutas.js.
app.use('/api/impresion/formato', requireAdminSeguro, rutasFormato);

app.patch('/api/impresion/impresoras/:id', requireAdminSeguro, async (req, res) => {
  try { res.json({ ok: true, impresora: await actualizarImpresora(req.negocioId, req.params.id, req.body || {}) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

app.get('/api/impresion/rutas', requireAdminSeguro, async (req, res) => {
  try { res.json({ rutas: await listarRutas(req.negocioId) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

app.post('/api/impresion/rutas', requireAdminSeguro, async (req, res) => {
  try { res.status(201).json({ ok: true, ruta: await crearRuta(req.negocioId, req.body || {}) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

// «Cambiar» en Rutas de preparación: la misma regla, otra impresora.
app.patch('/api/impresion/rutas/:id', requireAdminSeguro, async (req, res) => {
  try { res.json({ ok: true, ruta: await cambiarImpresoraDeRuta(req.negocioId, req.params.id, req.body?.impresoraId) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

app.delete('/api/impresion/rutas/:id', requireAdminSeguro, async (req, res) => {
  try { res.json(await eliminarRuta(req.negocioId, req.params.id)); }
  catch (e) { manejarErrorImpresion(res, e); }
});

// Prueba de impresora: pasa por la MISMA tubería que una comanda real
// (trabajo persistente -> entrega al Edge -> ACK). Si usara un atajo estaría
// probando un camino que la operación nunca recorre.
app.post('/api/impresion/impresoras/:id/prueba', requireAdminSeguro, async (req, res) => {
  try {
    const trabajo = await crearTrabajoDePrueba(req.negocioId, req.params.id, { solicitadoPor: req.usuarioId });
    await entregarTrabajos([trabajo]);
    res.status(201).json({ ok: true, trabajo: { id: trabajo.id, estado: trabajo.estado, impresora: trabajo.impresora_nombre } });
  } catch (e) { manejarErrorImpresion(res, e); }
});

app.get('/api/impresion/estado', requireAdminSeguro, async (req, res) => {
  try { res.json(await estadoImpresion(req.negocioId)); }
  catch (e) { manejarErrorImpresion(res, e); }
});

app.get('/api/impresion/trabajos', requireAdminSeguro, async (req, res) => {
  try { res.json({ trabajos: await listarTrabajos(req.negocioId, { limite: req.query.limite, estado: req.query.estado || null }) }); }
  catch (e) { manejarErrorImpresion(res, e); }
});

// Reimprimir crea un trabajo NUEVO que apunta al original; nunca resetea el
// viejo. Así queda registrado que hubo que reimprimir, quién lo pidió y por
// qué -- información que se perdería al reutilizar el trabajo anterior.
app.post('/api/impresion/trabajos/:id/reimprimir', requireAdminSeguro, async (req, res) => {
  try {
    const trabajo = await reimprimirTrabajo(req.negocioId, req.params.id, {
      usuarioId: req.usuarioId, motivo: req.body?.motivo || null,
    });
    await entregarTrabajos([trabajo]);
    res.status(201).json({ ok: true, trabajo: { id: trabajo.id, estado: trabajo.estado, original: trabajo.trabajo_original_id } });
  } catch (e) { manejarErrorImpresion(res, e); }
});

// «Reenviar a cocina»: la comanda del pedido vuelve a salir por Edge con las
// reglas de destino vigentes. Crea trabajos NUEVOS de reimpresión (con quién,
// cuándo y por qué); jamás registra el pedido otra vez ni toca su pago o su
// compra: es papel, no una venta. Un pedido sin pagar no se manda a cocina
// (409) y dos clics seguidos son un solo reenvío.
app.post('/api/pedidos/:folio/reenviar-cocina', requireAdminSeguro, requireModuloEnAltasPublicas('impresion'), async (req, res) => {
  try {
    const motivo = typeof req.body?.motivo === 'string' ? (req.body.motivo.trim().slice(0, 200) || null) : null;
    const r = await reenviarComandaDePedido({
      negocioId: req.negocioId, folio: String(req.params.folio || ''), usuarioId: req.usuarioId, motivo,
    });
    if (r.creados.length) await entregarTrabajos(r.creados);
    res.status(r.repetido ? 200 : 201).json({
      ok: true, reenvio: r.reenvio, repetido: r.repetido, trabajos: r.creados.length,
      impresoras: [...new Set(r.creados.map(t => t.impresora_nombre))], sinRuta: r.sinRuta, avisos: r.avisos,
    });
  } catch (e) { manejarErrorImpresion(res, e); }
});

// Reverso de venta contabilizada (SOLO admin, motivo obligatorio): cancela
// la venta consolidada en reportes (estado 'cancelado' + auditoría en
// datos.cancelacion), reabre la cuenta y garantiza folio nuevo en un
// re-cierre (reversos+1). Es el ÚNICO camino para deshacer una cuenta ya
// contabilizada -- reabrir directo responde 409 VENTA_CONTABILIZADA.
app.post('/api/restaurante/cuentas/:cuentaId/revertir-venta', requireAdminSeguro, requireModulo('restaurante'), async (req, res) => {
  try { res.json(await revertirVentaCuenta(req.params.cuentaId, req.negocioId, req.usuarioId, req.body?.motivo)); }
  catch (e) { manejarErrorRestaurante(res, e); }
});

app.get('/api/restaurante/indicadores', requireAuthSeguro, requireModulo('restaurante'), async (req, res) => {
  try { res.json(await indicadoresRestaurante(req.negocioId)); } catch (e) { manejarErrorRestaurante(res, e); }
});

app.post('/api/pedido-presencial', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  // negocioId EXCLUSIVAMENTE de req.negocioId (sesión/membresía ya
  // validada por requireAuthSeguro) -- nunca de body/query/headers. Falla
  // cerrado antes de registrar, persistir, emitir o imprimir: sin esto, el
  // pedido quedaba etiquetado con el respaldo temporal de Nonna Maye sin
  // importar qué negocio lo creó (hallazgo de la fase anterior). Sin
  // fallback aquí -- si req.negocioId falta, es un error real de sesión,
  // no un caso a rellenar.
  if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
    console.error('[Panel] POST /api/pedido-presencial: req.negocioId inválido u omitido — pedido rechazado (fail closed)');
    return res.status(401).json({ error: 'Sesión inválida — no se pudo determinar el negocio' });
  }
  const { items, nombre, forma_pago, total, descuento, motivo_descuento, billete, cambio,
          mixto_efectivo, mixto_terminal, rewards_telefono, rewards_nombre,
          rewards_canje_puntos, rewards_canje_tipo, rewards_canje_cupon } = req.body;
  // Lo que la caja canjea: puntos (siempre ha sido así) o el premio de la
  // tarjeta de visitas (migración 183). Cualquier otro valor es «puntos».
  const tipoCanjeRewards = rewards_canje_tipo === 'premio' ? 'premio' : 'puntos';
  // 188: qué cupón eligió la cajera ('final' o el id de uno de escalón). Sin
  // elegir, el de siempre. Uno que no tiene forma se rechaza antes de crear
  // la venta.
  let cuponCanjeRewards = null;
  if (tipoCanjeRewards === 'premio' && rewards_canje_cupon != null && rewards_canje_cupon !== '') {
    try { cuponCanjeRewards = normalizarCuponCanje(rewards_canje_cupon); }
    catch { return res.status(400).json({ error: 'Cupón inválido' }); }
  }
  if (!items || !items.length) return res.status(400).json({ error: 'Sin items' });
  // Items del MENU (producto_id): el servidor resuelve nombre, precio base y
  // modificadores desde la base del propio negocio -- el precio que mande el
  // frontend se ignora. Los items libres (sin producto_id) conservan el
  // comportamiento manual de siempre para lo que no esta en el menu.
  let itemsResueltos;
  try {
    // Fase 2.4: con `envio_solo_como_cargo`, el envío no entra como producto
    // (el mostrador no tiene campo de envío: se cobra desde Envíos).
    await rechazarEnvioComoProducto(req.negocioId, items);
    itemsResueltos = [];
    for (const it of items) {
      if (it && it.producto_id !== undefined && it.producto_id !== null && it.producto_id !== '') {
        const r = await resolverProductoConModificadores(req.negocioId, it.producto_id, it.modificadores);
        const cantidad = Math.max(1, Math.min(99, parseInt(it.cantidad, 10) || 1));
        const notasLibres = String(it.notas || '').slice(0, 300);
        itemsResueltos.push({
          producto_id: r.producto.id,
          nombre: r.producto.nombre,
          cantidad,
          precio_unitario: r.precioUnitario,
          precio_base: r.precioBase,
          modificadores: r.modificadores,
          notas: [r.texto, notasLibres].filter(Boolean).join(' · ').slice(0, 400),
        });
      } else {
        itemsResueltos.push(it);
      }
    }
  } catch (e) {
    if (e instanceof ModificadoresError) return res.status(400).json({ error: e.message, codigo: e.codigo });
    if (e instanceof EnvioComoProductoError) return res.status(400).json({ error: e.message, codigo: e.codigo });
    console.error('[Panel] Error resolviendo items presenciales:', e.message);
    return res.status(500).json({ error: 'No se pudo preparar el pedido' });
  }
  const todosDelMenu = itemsResueltos.length > 0 && itemsResueltos.every(i => i && i.producto_id);
  items.length = 0;
  items.push(...itemsResueltos);
  const subtotal = items.reduce((s, i) => s + (i.precio_unitario || 0) * (i.cantidad || 1), 0);
  // Promociones automáticas del canal «Punto de venta», igual que el POS de
  // envíos (services/promocionesMostrador.js). Nunca lanza: si el motor falla
  // o el negocio las apagó, el pedido nace sin promoción, como antes.
  const promoMostrador = await promocionesParaMostrador({
    negocioId: req.negocioId, items, subtotal, telefono: rewards_telefono?.trim() || null,
  });
  const descPromo = promoMostrador.descuento;
  const desc     = parseFloat(descuento) || 0;
  const autorizacionPresencial = autorizarDescuento({
    rol: req.rol, subtotal, descuento: desc, motivo: motivo_descuento, requiereMotivo: false,
  });
  if (!autorizacionPresencial.ok) {
    return res.status(autorizacionPresencial.status).json({
      error: autorizacionPresencial.mensaje, codigo: autorizacionPresencial.codigo,
    });
  }
  const descAutorizado = autorizacionPresencial.descuento;
  // Si hay cliente Rewards asignado (teléfono real), usarlo como cliente
  // del pedido -- si no, un cliente técnico determinista por negocio (ver
  // idClienteTecnicoPresencial arriba), nunca el literal 'presencial'
  // global ni un valor que el cliente HTTP pueda controlar.
  const tieneTelefonoReal = !!rewards_telefono?.trim();
  const clienteTel = tieneTelefonoReal ? rewards_telefono.trim() : idClienteTecnicoPresencial(req.negocioId);
  const clienteNom = (tieneTelefonoReal ? (rewards_nombre || nombre) : (nombre || 'Cliente presencial')) || 'Cliente presencial';
  // ── Captura vs cobro (reingeniería UX) ──
  // Sin forma_pago (o 'por_cobrar' explícito) el pedido NACE ABIERTO: se
  // captura, imprime comanda y aparece en el tablero, pero el cobro completo
  // (forma de pago, descuento, billete/mixto, canje Rewards) ocurre después
  // vía PATCH /pedidos/:folio/cobro. Con forma_pago explícita se conserva el
  // flujo clásico intacto (crear = cobrar) por compatibilidad.
  const esPorCobrar = !forma_pago || forma_pago === 'por_cobrar';
  // Flujo clásico con promoción: el manual no puede pasar lo que queda
  // después de ella (misma regla que el cobro).
  if (!esPorCobrar && descPromo > 0 && descAutorizado > subtotal - descPromo + 0.009) {
    return res.status(400).json({ error: 'El descuento supera lo que queda después de la promoción' });
  }
  const orden = {
    items,
    subtotal,
    // `descuento` es el total descontado (promoción + manual), igual que en el
    // POS de envíos; el manual sigue aparte en `descuento_valor`.
    descuento: esPorCobrar ? descPromo : redondear(descAutorizado + descPromo),
    motivo_descuento: esPorCobrar ? null : autorizacionPresencial.motivo,
    ...(!esPorCobrar && descAutorizado > 0 ? {
      descuento_tipo: 'monto_fijo', descuento_valor: descAutorizado, descuento_por: req.usuarioId || null,
    } : {}),
    billete: esPorCobrar ? 0 : (parseFloat(billete) || 0),
    cambio: esPorCobrar ? 0 : (parseFloat(cambio) || 0),
    mixto_efectivo: esPorCobrar ? null : (parseFloat(mixto_efectivo) || null),
    mixto_terminal: esPorCobrar ? null : (parseFloat(mixto_terminal) || null),
    // Con un pedido 100% de menu el total lo fija el servidor (subtotal
    // recalculado - descuento): el frontend no puede mandar un total propio.
    // Con items libres se conserva el comportamiento manual de siempre.
    // Un por_cobrar nace con total = subtotal menos la promoción automática
    // (sin descuento manual ni canje): el total FINAL lo fija el servidor al
    // cobrar. El frontend no conoce la promoción, así que su total tampoco.
    total: totalConPromoMostrador(esPorCobrar
      ? Math.round(subtotal * 100) / 100
      : (todosDelMenu ? Math.round((subtotal - descAutorizado) * 100) / 100 : (total ?? (subtotal - descAutorizado))),
      descPromo),
    ...(promoMostrador.promociones.length ? { promociones: promoMostrador.promociones } : {}),
    modalidad: 'recoger en tienda',
    canal: 'presencial',
    forma_pago: esPorCobrar ? 'por_cobrar' : forma_pago,
    ...(esPorCobrar ? { pago_confirmado: false } : {}),
    cliente: { nombre: clienteNom, telefono: clienteTel },
    costo_envio: 0,
    negocioId: req.negocioId
  };
  orden.descuentos = construirDesgloseDescuentos({
    manual: !esPorCobrar && descAutorizado > 0 ? {
      monto: descAutorizado, tipo: 'monto_fijo', motivo: autorizacionPresencial.motivo,
      // La captura presencial clásica no tenía una autorización explícita;
      // conservar el actor de sesión aquí inventaría un dato histórico.
      autorizadoPor: null,
    } : null,
    promociones: promoMostrador.promociones,
    rewards: null,
  });
  // Rewards en pedido abierto: el canje se RESERVA como intención pero solo
  // se CONSUME al cobrar con éxito — cancelar antes del cobro nunca quema
  // puntos. (En el flujo clásico el canje sigue consumiéndose al crear.)
  const puntosIntencion = parseInt(rewards_canje_puntos) || 0;
  if (esPorCobrar && puntosIntencion > 0 && rewards_telefono?.trim()) {
    orden.rewards_pendiente = { telefono: rewards_telefono.trim(), nombre: rewards_nombre || null, puntos: puntosIntencion, tipo: tipoCanjeRewards,
      ...(cuponCanjeRewards ? { cupon: cuponCanjeRewards } : {}) };
  }
  let pedido;
  const clavePresencial=req.get('Idempotency-Key');
  const reservaPresencial=reservarIdempotencia(req.negocioId,clavePresencial?'presencial:'+clavePresencial:null);
  if(!reservaPresencial.reservado){
    let folio=reservaPresencial.folio;
    if(!folio&&reservaPresencial.enCurso){
      try{folio=await reservaPresencial.enCurso;}catch{return res.status(409).json({error:'La venta anterior no se confirmó. Intenta de nuevo.'});}
    }
    const {rows:[anterior]}=await pool.query('SELECT datos FROM pedidos_activos WHERE negocio_id=$1 AND folio=$2',[req.negocioId,folio]);
    if(!anterior)return res.status(409).json({error:'Revisa el historial antes de volver a registrar esta venta.'});
    return res.json({ok:true,pedido:{...anterior.datos,id:folio},existente:true});
  }
  try {
    pedido = await registrarPedido(orden, 'presencial');
    reservaPresencial.confirmar(pedido.id);
  } catch (e) {
    reservaPresencial.liberar(e);
    console.error('[Panel] Error registrando pedido presencial:', e.message);
    return res.status(500).json({ error: 'No se pudo registrar el pedido' });
  }
  if (promoMostrador.promociones.length) {
    console.log(`[Mostrador] ${pedido.id}: promociones automáticas -$${descPromo} (${promoMostrador.promociones.map(p => p.nombre).join(', ')})`);
    registrarUsoPromosMostrador({
      negocioId: req.negocioId, folio: pedido.id, promociones: promoMostrador.promociones,
      telefono: tieneTelefonoReal ? clienteTel : null, montoVenta: Number(pedido.total) || 0,
    });
  }
  emitirPedido(pedido).catch(e => console.error(`[Pedido] emitirPedido(${pedido.id}) fallo sin emitir efectos externos: ${e.message}`));
  // Persistencia en el historial (tabla pedidos) -- AWAITED antes de
  // responder (antes corría en segundo plano). Contrato de la reingeniería:
  // cuando el frontend recibe el OK de creación, TODA la persistencia del
  // pedido ya está confirmada — el cobro inmediato (PATCH /pedidos/:folio/
  // cobro) nunca puede correr contra una fila que aún no existe. La fila
  // operativa (pedidos_activos, la que usa el cobro/corte/historial) ya la
  // escribió registrarPedido de forma síncrona; esto cubre además la fila
  // de archivo. Si el archivo falla, se loguea sin tumbar la creación (el
  // pedido operativo es válido; el espejo del cobro sobre `pedidos` es
  // best-effort).
  // Orden: upsertCliente ANTES de guardarPedido (FK pedidos.telefono →
  // clientes.telefono, hallazgo de fase anterior); se pasa "pedido" (no
  // "orden") porque solo el objeto de registrarPedido trae el folio.
  try {
    const { upsertCliente, guardarPedido } = await import('./services/database.js');
    await upsertCliente(clienteTel, clienteNom, pedido.negocioId);
    await guardarPedido(clienteTel, pedido, pedido.negocioId);
  } catch (e) {
    console.error('[Panel] Error persistiendo pedido presencial en historial:', e.message);
  }

  // Rewards — canje inmediato SOLO en el flujo clásico (crear = cobrar).
  // En un pedido por_cobrar el canje quedó como intención (rewards_pendiente)
  // y lo consume el endpoint de cobro.
  let canjeInfo = null;
  const puntosACanjear = esPorCobrar ? 0 : (parseInt(rewards_canje_puntos) || 0);
  if (puntosACanjear > 0 && rewards_telefono?.trim()) {
    try {
      canjeInfo = await registrarCanje(pedido.id, rewards_telefono.trim(), puntosACanjear, 'operador', req.negocioId,
        { tipo: tipoCanjeRewards, ...(cuponCanjeRewards ? { cupon: cuponCanjeRewards } : {}) });
      if (!canjeInfo) canjeInfo = await obtenerCanjeDeFolio(pedido.id, req.negocioId);
      if (canjeInfo) {
        // registrarCanje ya estampó la fila operativa dentro de su
        // transacción. Actualizamos el espejo histórico y la respuesta de
        // este proceso para que los tres lectores vean el mismo neto.
        const totalConCanje = Math.max(0, Math.round((Number(pedido.total || 0) - Number(canjeInfo.monto || 0)) * 100) / 100);
        const snapshotCanje = { puntos: canjeInfo.puntos, monto: canjeInfo.monto, usuario: canjeInfo.usuario || 'operador',
          ...(canjeInfo.tipo === 'premio' ? { tipo: 'premio', visitas: canjeInfo.visitas, ...(canjeInfo.premio ? { premio: canjeInfo.premio } : {}),
            ...(canjeInfo.cupon ? { cupon: canjeInfo.cupon } : {}) } : {}) };
        await pool.query(
          `UPDATE pedidos SET total = $1 WHERE folio = $2 AND negocio_id = $3`,
          [totalConCanje, pedido.id, req.negocioId]);
        Object.assign(pedido, { total: totalConCanje, rewards_canje: snapshotCanje });
      }
    } catch (e) {
      console.error(`[Rewards] ❌ Error en canje POS (${pedido.id}):`, e.message);
      // El pedido ya fue registrado — devolvemos advertencia pero no fallamos
      return res.json({ ok: true, pedido, rewards_warning: e.message });
    }
  }
  // Fase 2 -- completa `datos.descuentos.rewards` DESPUÉS del canje, porque
  // (igual que el legacy `canje` de la respuesta) el monto no se conoce
  // hasta que `registrarCanje` corre. `datos || jsonb` es un merge de nivel
  // raíz (Postgres no hace merge profundo): se reconstruye el objeto
  // `descuentos` COMPLETO con los mismos valores de manual/promociones que
  // ya se escribieron al crear, para no perderlos al pisar la clave.
  if (canjeInfo) {
    const descuentosConRewards = construirDesgloseDescuentos({
      manual: orden.descuentos.manual.monto > 0 ? orden.descuentos.manual : null,
      promociones: promoMostrador.promociones,
      rewards: { monto: canjeInfo.monto, puntos: canjeInfo.puntos },
    });
    await pool.query(
      `UPDATE pedidos_activos SET datos = datos || $3::jsonb, updated_at = NOW()
        WHERE folio = $1 AND negocio_id = $2`,
      [pedido.id, req.negocioId, JSON.stringify({ descuentos: descuentosConRewards })]);
    pedido.descuentos = descuentosConRewards;
  }

  // Compatibilidad con clientes antiguos que todavía mandan forma_pago al
  // crear el pedido (el panel actual cobra en un paso separado). Si ya nació
  // pagado, deja también la liga y el QR disponibles en el snapshot devuelto.
  if (!esPorCobrar) {
    const autofactura = await prepararAutofacturaParaTicket(req.negocioId, pedido.id, 'pedido_presencial');
    if (autofactura) Object.assign(pedido, {
      autofacturaUrl: autofactura.url,
      autofacturaQr: autofactura.qr,
    });
    autoemitirReciboSilencioso(req.negocioId, pedido.id, 'pedido_presencial').catch(() => {});
  }
  res.json({ ok: true, pedido, canje: canjeInfo });
});

// ── Cobro de un pedido abierto (reingeniería UX: captura ≠ cobro) ───────────
// Cierra el ciclo de un pedido creado como por_cobrar: el SERVIDOR recalcula
// subtotal desde los items persistidos, autoriza el descuento (staff ≤ 10%,
// misma regla que el POS aplicaba solo en frontend), consume el canje Rewards
// reservado (idempotente por folio) y fija el total final. Transaccional e
// idempotente (cobrarPedidoActivo: FOR UPDATE + regate): doble click = un
// solo cobro; el reintento recibe yaCobrado. NO imprime nada: la comanda
// salió al crear y el ticket sigue siendo manual.
// Staff puede cobrar (requireAuthSeguro + módulo pos): es el mismo rol que
// hoy cobra al crear en mostrador. negocioId EXCLUSIVAMENTE de la sesión.
app.patch('/pedidos/:folio/cobro', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
    return res.status(401).json({ error: 'Sesión inválida — no se pudo determinar el negocio' });
  }
  const { folio } = req.params;
  const { forma_pago, descuento, motivo_descuento, billete, mixto_efectivo, mixto_terminal,
          usd_recibido, pesos_recibidos, tipo_cambio_visto } = req.body || {};
  // Fijas (efectivo, terminal, mixto) + las configurables activas con POS
  // (formas_cobro, 097), como 'rappi': se asientan sin billete ni cambio,
  // igual que terminal, y la Caja las suma en la tarjeta que el negocio les
  // puso. Si la lista no se puede leer, formasCobroDelPOS da la inicial:
  // nadie se queda sin cobrar por eso. Dólares es fija y va aparte (abajo).
  const cobroPOS = await formasCobroDelPOS(req.negocioId);
  if (forma_pago !== FORMA_DOLARES && !cobroPOS.aceptadas.includes(forma_pago)) {
    const configurada = cobroPOS.filas.find(f => f.clave === forma_pago);
    return res.status(400).json({ error: !configurada
      ? `forma_pago inválida (${cobroPOS.aceptadas.join(', ')})`
      : configurada.activo
        ? `${configurada.nombre} no se cobra desde el POS`
        : `${configurada.nombre} está desactivada como forma de cobro` });
  }
  // Dólares (services/dolares.js): solo si el negocio los acepta, en billetes
  // enteros y al tipo de cambio que tiene el SERVIDOR. Si la pantalla mostraba
  // otro, el cajero ya le dijo al cliente un cambio equivocado: se rechaza
  // antes de tocar el pedido o el canje, y el panel recalcula.
  let cobroUsd = null;
  if (forma_pago === FORMA_DOLARES) {
    const cfgUsd = await configDolares(req.negocioId);
    if (!dolaresCobrables(cfgUsd)) {
      return res.status(400).json({ error: motivoSinDolares(cfgUsd), code: 'DOLARES_APAGADOS' });
    }
    if (leerTipoCambio(tipo_cambio_visto) !== cfgUsd.tipo_cambio) {
      return res.status(409).json({
        error: `El tipo de cambio ahora es $${cfgUsd.tipo_cambio.toFixed(2)}: revisa el cambio antes de cobrar`,
        code: 'TIPO_CAMBIO_CAMBIO', tipo_cambio: cfgUsd.tipo_cambio });
    }
    // Fase 2: puede completar con pesos en efectivo (vacío o 0 si no).
    try {
      cobroUsd = { usd: leerDolaresRecibidos(usd_recibido), pesos: leerPesosRecibidos(pesos_recibidos), tipo_cambio: cfgUsd.tipo_cambio };
    } catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }
  }

  const { obtenerPedidoActivoParaCobro, cobrarPedidoActivo } = await import('./services/database.js');
  const fila = await obtenerPedidoActivoParaCobro(folio, req.negocioId);
  if (!fila) return res.status(404).json({ error: 'Pedido no encontrado' });
  if (fila.estado === 'cancelado') return res.status(409).json({ error: 'El pedido está cancelado' });
  const datos = fila.datos || {};
  if (datos.pago_confirmado === true) {
    return res.json({ ok: true, yaCobrado: true, folio, forma_pago: datos.forma_pago, total: datos.total });
  }

  // Subtotal REAL: recalculado de los items persistidos — el cliente nunca
  // decide el total final.
  const items = Array.isArray(datos.items) ? datos.items : [];
  const subtotal = Math.round(items.reduce((s, i) =>
    s + (parseFloat(i.precio_unitario) || 0) * (Math.max(1, parseInt(i.cantidad, 10) || 1)), 0) * 100) / 100;

  // Descuento autorizado en servidor: motivo obligatorio y staff máximo 10 %
  // del subtotal. La regla vive en services/descuentos.js y es la MISMA que
  // aplica Restaurante: un solo sitio donde cambiar el límite.
  const desc = Math.round((parseFloat(descuento) || 0) * 100) / 100;
  const autorizacion = autorizarDescuento({ rol: req.rol, subtotal, descuento: desc, motivo: motivo_descuento });
  if (!autorizacion.ok) return res.status(autorizacion.status).json({ error: autorizacion.mensaje });

  // Promociones ya aplicadas al pedido (las automáticas de la captura de
  // mostrador, promocionesMostrador.js, y las de «Aplicar promoción»). Su
  // importe lo decidió el servidor al aplicarlas; el cobro lo respeta en vez
  // de recalcular el total sin ellas. Se valida ANTES del canje de Rewards:
  // un rechazo aquí no puede dejar puntos consumidos.
  const promosPedido = Array.isArray(datos.promociones) ? datos.promociones : [];
  const descPromo = Math.min(subtotal, Math.round(promosPedido.reduce((s, p) =>
    s + (parseFloat(p?.descuento) || 0), 0) * 100) / 100);
  if (desc > subtotal - descPromo + 0.009) {
    return res.status(400).json({ error: 'El descuento supera lo que queda después de la promoción' });
  }

  // Canje Rewards reservado en la captura: se consume AQUÍ (registrarCanje es
  // idempotente por folio — un reintento no vuelve a mover puntos; el monto
  // original se recupera de rewards_movements).
  let canje = null;
  if (datos.rewards_pendiente?.puntos > 0 && datos.rewards_pendiente?.telefono) {
    try {
      canje = await registrarCanje(folio, datos.rewards_pendiente.telefono,
        parseInt(datos.rewards_pendiente.puntos, 10), 'operador', req.negocioId);
      if (!canje) canje = await obtenerCanjeDeFolio(folio, req.negocioId);
    } catch (e) {
      return res.status(400).json({ error: `Rewards: ${e.message}` });
    }
  }
  const montoCanje = canje ? (parseFloat(canje.monto) || 0) : 0;

  const totalFinal = Math.max(0, Math.round((subtotal - descPromo - desc - montoCanje) * 100) / 100);

  // Pago: efectivo con billete/cambio o mixto que debe cubrir el total.
  // Dólares: deben cubrir el total ya con descuentos y canje; el cambio es en
  // pesos y el detalle queda en pago_dolares.
  let bil = 0, cam = 0, mEfe = null, mTer = null, pagoUsd = null;
  if (cobroUsd) {
    try { pagoUsd = calcularCobroDolares({ total: totalFinal, usd: cobroUsd.usd, tipoCambio: cobroUsd.tipo_cambio, pesos: cobroUsd.pesos }); }
    catch (e) { return res.status(400).json({ error: e.message, code: e.code, necesarios: e.necesarios ?? null }); }
    cam = pagoUsd.cambio;
  } else if (forma_pago === 'mixto') {
    mEfe = Math.round((parseFloat(mixto_efectivo) || 0) * 100) / 100;
    mTer = Math.round((parseFloat(mixto_terminal) || 0) * 100) / 100;
    if (mEfe <= 0 || mTer <= 0) return res.status(400).json({ error: 'Pago mixto requiere monto en efectivo y en terminal' });
    if (mTer > totalFinal + 0.009) return res.status(400).json({ error: 'La parte en terminal no puede exceder el total' });
    if (mEfe + mTer < totalFinal - 0.009) return res.status(400).json({ error: 'El pago mixto no cubre el total' });
    bil = mEfe;
    cam = Math.round((mEfe + mTer - totalFinal) * 100) / 100;
  } else if (forma_pago === 'efectivo') {
    bil = Math.round((parseFloat(billete) || 0) * 100) / 100;
    if (bil > 0 && bil < totalFinal - 0.009) return res.status(400).json({ error: 'El billete no cubre el total' });
    cam = bil > 0 ? Math.round((bil - totalFinal) * 100) / 100 : 0;
  }

  // Fase 2 -- bloque normalizado DUAL-WRITE. Este es el único de los cuatro
  // canales con descuento manual que sí pasa por `autorizarDescuento`
  // (arriba): `autorizadoPor` es legítimo aquí porque hubo una autorización
  // real, a diferencia del POS de mostrador o el presencial clásico.
  const descuentosCobro = construirDesgloseDescuentos({
    manual: desc > 0 ? {
      monto: desc, tipo: 'monto_fijo', motivo: String(motivo_descuento).trim(),
      autorizadoPor: req.usuarioId || null,
    } : null,
    promociones: promosPedido.length ? promosPedido
      : (Array.isArray(datos.descuentos?.promociones) ? datos.descuentos.promociones : []),
    rewards: canje ? { monto: montoCanje, puntos: canje.puntos } : null,
  });

  const campos = {
    forma_pago,
    subtotal,
    // `descuento` es el total descontado (manual + promociones), igual que en
    // un pedido del POS; el manual solo sigue en `descuento_valor`/`motivo`.
    descuento: Math.round((desc + descPromo) * 100) / 100,
    motivo_descuento: desc > 0 ? String(motivo_descuento).trim() : null,
    ...(desc > 0 ? {
      descuento_tipo: 'monto_fijo', descuento_valor: desc, descuento_por: req.usuarioId || null,
    } : {}),
    billete: bil,
    cambio: cam,
    mixto_efectivo: mEfe,
    mixto_terminal: mTer,
    ...(pagoUsd ? { pago_dolares: pagoUsd.pago_dolares } : {}),
    total: totalFinal,
    pago_confirmado: true,
    cobrado_at: new Date().toISOString(),
    descuentos: descuentosCobro,
    ...(canje ? { rewards_canje: { puntos: canje.puntos, monto: montoCanje } } : {}),
  };
  const r = await cobrarPedidoActivo(folio, req.negocioId, campos);
  if (r.error === 'no_encontrado') return res.status(404).json({ error: 'Pedido no encontrado' });
  if (r.error === 'cancelado') return res.status(409).json({ error: 'El pedido está cancelado' });
  if (r.error) return res.status(500).json({ error: 'No se pudo registrar el cobro' });
  if (r.yaCobrado) {
    return res.json({ ok: true, yaCobrado: true, folio, forma_pago: r.datos.forma_pago, total: r.datos.total });
  }

  // Memoria + tiempo real (mensajes WS existentes; SIN impresión nueva)
  const { obtenerPedidoPorId } = await import('./orders/orderManager.js');
  const p = obtenerPedidoPorId(folio, req.negocioId);
  if (p) Object.assign(p, {
    forma_pago, total: totalFinal, subtotal, descuento: campos.descuento,
    billete: bil, cambio: cam, mixto_efectivo: mEfe, mixto_terminal: mTer, pago_confirmado: true,
    ...(pagoUsd ? { pago_dolares: pagoUsd.pago_dolares } : {}),
  });
  broadcastNegocio(req.negocioId, { tipo: 'actualizar_pago', id: folio, forma_pago,
    ...(pagoUsd ? { pago_dolares: pagoUsd.pago_dolares, cambio: cam } : {}) });
  broadcastNegocio(req.negocioId, { tipo: 'pago_confirmado', pedidoId: folio });
  console.log(`[Panel] Pedido ${folio} COBRADO — ${forma_pago} $${totalFinal}`
    + (pagoUsd ? ` (USD ${pagoUsd.pago_dolares.usd} a $${pagoUsd.pago_dolares.tipo_cambio}`
      + (pagoUsd.pago_dolares.pesos_mxn ? ` + $${pagoUsd.pago_dolares.pesos_mxn} en pesos` : '') + `, cambio $${cam})` : ''));
  // El ticket del POS se abre en el navegador inmediatamente después de
  // esta respuesta. Preparar aquí la liga (sin emitir CFDI) garantiza que
  // ese mismo ticket ya lleve el QR; la emisión automática sigue aparte.
  const autofactura = await prepararAutofacturaParaTicket(req.negocioId, folio, 'cobro_pos');
  autoemitirReciboSilencioso(req.negocioId, folio, 'cobro_pos').catch(() => {});
  res.json({
    ok: true, folio, forma_pago, subtotal, descuento: campos.descuento,
    canje: canje ? { puntos: canje.puntos, monto: montoCanje } : null,
    total: totalFinal, cambio: cam,
    // Solo en un cobro en dólares: la respuesta de los demás no cambia.
    ...(pagoUsd ? { pago_dolares: pagoUsd.pago_dolares } : {}),
    autofacturaUrl: autofactura?.url || null,
    autofacturaQr: autofactura?.qr || null,
  });
});

// «Aplicar promoción» a un pedido ya tomado (services/promocionManual.js).
// El importe lo calcula el servidor con las reglas de la promoción; fuera de
// su horario o vigencia solo la aplica un administrador, con motivo.
app.get('/api/pedidos/:folio/promociones-aplicables', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
    return res.status(401).json({ error: 'Sesión inválida — no se pudo determinar el negocio' });
  }
  try {
    const { listarPromocionesParaPedido } = await import('./services/promocionManual.js');
    res.json(await listarPromocionesParaPedido(req.negocioId, req.params.folio));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, codigo: e.codigo });
    console.error('[Promo manual] Error listando promociones:', e.message);
    res.status(500).json({ error: 'No se pudieron cargar las promociones' });
  }
});

app.post('/api/pedidos/:folio/promocion', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
    return res.status(401).json({ error: 'Sesión inválida — no se pudo determinar el negocio' });
  }
  const { folio } = req.params;
  try {
    const { aplicarPromocionManual } = await import('./services/promocionManual.js');
    const r = await aplicarPromocionManual(req.negocioId, folio, {
      promocionId: req.body?.promocionId, motivo: req.body?.motivo,
      rol: req.rol, usuarioId: req.usuarioId || null,
    });
    // Memoria + tiempo real: la tarjeta se repinta con el total nuevo en
    // todos los paneles del negocio. Sin impresión nueva.
    const { obtenerPedidoPorId } = await import('./orders/orderManager.js');
    const p = obtenerPedidoPorId(folio, req.negocioId);
    if (p) Object.assign(p, r.cambios);
    broadcastNegocio(req.negocioId, { tipo: 'pedido_promocion', id: folio, cambios: r.cambios });
    res.json({ ok: true, folio, promocion: r.promocion, descuento: r.descuento, total: r.total, cambios: r.cambios });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, codigo: e.codigo });
    console.error(`[Promo manual] Error aplicando promoción a ${folio}:`, e.message);
    res.status(500).json({ error: 'No se pudo aplicar la promoción' });
  }
});

// «Quitar promoción» de un pedido abierto: solo administrador, con motivo
// (services/promocionManual.js → quitarPromocionDePedido). Mismo mensaje WS que
// aplicar: la tarjeta se repinta con el total nuevo, sin imprimir nada.
app.delete('/api/pedidos/:folio/promociones/:promocionId', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
    return res.status(401).json({ error: 'Sesión inválida — no se pudo determinar el negocio' });
  }
  const { folio, promocionId } = req.params;
  try {
    const { quitarPromocionDePedido } = await import('./services/promocionManual.js');
    const r = await quitarPromocionDePedido(req.negocioId, folio, {
      promocionId, motivo: req.body?.motivo, rol: req.rol, usuarioId: req.usuarioId || null,
    });
    const { obtenerPedidoPorId } = await import('./orders/orderManager.js');
    const p = obtenerPedidoPorId(folio, req.negocioId);
    if (p) Object.assign(p, r.cambios);
    broadcastNegocio(req.negocioId, { tipo: 'pedido_promocion', id: folio, cambios: r.cambios });
    res.json({ ok: true, folio, promocion: r.promocion, descuento: r.descuento, total: r.total, cambios: r.cambios });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message, codigo: e.codigo });
    console.error(`[Promo manual] Error quitando promoción de ${folio}:`, e.message);
    res.status(500).json({ error: 'No se pudo quitar la promoción' });
  }
});

// «Cancelar pedido» del personal (el administrador usa POST
// /api/admin/pedido/:folio/cancelar). Ya NO borra (auditoría del 28-sep: 36
// folios desaparecieron sin rastro desde el 27-ago): pide el motivo, cancela
// el pedido y lo retira del tablero. La fila se queda como 'cancelado' con
// motivo, quién la pidió y quién la autorizó, y el historial la muestra en
// «Canceladas y sin venta».
//
// Quién autoriza (Fase 1, bloque 1.1): la clave PERSONAL de autorización de
// la 101, la misma que quita platillos en las mesas, con el mismo contador de
// intentos (5 fallos bloquean unos minutos). La contraseña maestra
// (ADMIN_PASSWORD) ya no cancela: era una sola clave compartida y no decía
// quién. Mientras el negocio no tenga a nadie con clave, cancela solo la
// sesión de administrador, igual que en las mesas.
const STATUS_AUTORIZA_CANCELAR = { PIN_REQUERIDO: 400, PIN_INCORRECTO: 401, PIN_BLOQUEADO: 429, SIN_AUTORIZACION: 403 };
async function autorizaCancelarPedido(req) {
  if (req.rol === 'admin') return { id: req.usuarioId || null, nombre: null, rol: 'admin' };
  if (!(await hayAutorizadores(req.negocioId))) {
    throw Object.assign(new Error('Para cancelar hace falta un administrador: registra una clave de autorización en Configuración › Usuarios.'),
      { code: 'SIN_AUTORIZACION' });
  }
  // Misma clave de intentos que «quitar platillo»: alternar entre las dos
  // rutas no da más oportunidades de adivinar.
  return verificarPinAutorizacion(req.negocioId, req.body?.pin, `${req.usuarioId || 'sin-usuario'}:${req.ip}`);
}
app.delete('/pedidos/:id', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  const motivo = String(req.body?.motivo ?? '').trim().slice(0, 200);
  if (!motivo) return res.status(400).json({ error: 'Escribe por qué se quita el pedido', codigo: 'MOTIVO_REQUERIDO' });
  let autoriza;
  try {
    autoriza = await autorizaCancelarPedido(req);
  } catch (e) {
    const status = STATUS_AUTORIZA_CANCELAR[e.code];
    if (!status) throw e;
    return res.status(status).json({ error: e.message, codigo: e.code });
  }
  const folio = req.params.id;
  const ok = await cancelarPedidoActivo(folio, motivo, req.negocioId, req.usuarioId, autoriza);
  if (!ok) return res.status(404).json({ error: 'Pedido no encontrado' });
  retirarPedidoDeMemoria(folio, req.negocioId);
  broadcastNegocio(req.negocioId, { tipo: 'cancelar_pedido', id: folio, motivo });
  console.log(`[Panel] Pedido ${folio} CANCELADO (no borrado) usuario=${req.usuarioId || '-'} autorizo=${autoriza.id || '-'} rol_autoriza=${autoriza.rol}`);
  revertirMovimientosFolio(folio, req.negocioId).catch(e =>
    console.error(`[Rewards] Error en reverso al quitar ${folio}:`, e.message)
  );
  res.json({ ok: true, cancelado: true });
});

// Actualizar forma de pago — solo admin
// negocioId OBLIGATORIO (Auditoría P0, Categoría B): un folio de otro
// negocio responde 404, idéntico a un folio inexistente -- nunca revela
// cuál de los dos casos ocurrió, nunca modifica nada ajeno.
app.patch('/api/admin/pedido/:folio/pago', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { folio } = req.params;
  const { forma_pago, usd_recibido, pesos_recibidos } = req.body;
  if (!forma_pago) return res.status(400).json({ error: 'forma_pago requerida' });
  // Esto CORRIGE la forma de pago de un pedido ya cobrado; no registra un
  // cobro. En uno por cobrar solo cambiaba la etiqueta y el pedido se quedaba
  // «Por cobrar» en Caja para siempre (15 así en Obispado en 30 días): ahí
  // se usa «Cobrar».
  const situacion = await situacionPedidoActivo(folio, req.negocioId);
  // A dólares (services/dolares.js): solo un pedido YA cobrado, con los
  // dólares que dio el cliente y el tipo de cambio de la hora del cobro. Va
  // antes de los flujos de pago pendiente: esos le preguntan a Clip y solo
  // saben pasar a efectivo o terminal.
  if (forma_pago === FORMA_DOLARES) {
    if (situacion?.liberado_a_presencial) {
      return res.status(409).json({ error: 'Este pedido pasó a cobro en persona: ✏️ solo lo cambia entre efectivo y terminal' });
    }
    try {
      const r = await corregirPagoADolares(req.negocioId, folio, { usd: usd_recibido, pesos: pesos_recibidos });
      const { obtenerPedidoPorId } = await import('./orders/orderManager.js');
      const p = obtenerPedidoPorId(folio, req.negocioId);
      const cambios = {
        forma_pago: FORMA_DOLARES, pago_dolares: r.datos.pago_dolares, cambio: r.datos.cambio,
        billete: 0, mixto_efectivo: null, mixto_terminal: null,
      };
      if (p) Object.assign(p, cambios);
      broadcastNegocio(req.negocioId, { tipo: 'actualizar_pago', id: folio, ...cambios });
      console.log(`[Panel] Pedido ${folio} corregido a dólares: USD ${r.datos.pago_dolares.usd} a $${r.datos.pago_dolares.tipo_cambio} usuario=${req.usuarioId || '-'}`);
      return res.json({ ok: true, ...cambios });
    } catch (e) {
      const status = { NO_ENCONTRADO: 404, CANCELADO: 409, POR_COBRAR: 409, MESA: 409, SIN_TIPO_CAMBIO: 409,
        DOLARES_INVALIDOS: 400, DOLARES_NO_CUBREN: 400, PESOS_INVALIDOS: 400, PESOS_CUBREN_SOLOS: 400 }[e.code];
      if (status) return res.status(status).json({ error: e.message, code: e.code });
      console.error(`[PATCH /api/admin/pedido/:folio/pago] ${folio} (dólares): ${e.message}`);
      return res.status(500).json({ error: 'No se pudo cambiar la forma de pago' });
    }
  }
  // XAB-1130 (2-oct): sobre un pedido que espera el pago con enlace, o ya
  // cancelado, reetiquetar no hacía nada y engañaba (el pedido se cancelaba
  // solo a los 30 min). Ahora responde 409 diciendo qué hacer y, con la
  // bandera pago_presencial_libera_pendiente, pasar a efectivo o terminal lo
  // manda a cocina (orders/liberarPagoPresencial.js). Va antes del candado de
  // mostrador: a un cancelado no se le pide «Cobrar».
  if (situacion && (situacion.estado === 'pendiente_pago' || situacion.estado === 'cancelado')) {
    try {
      const r = await atenderCambioDePagoSobrePendiente({
        negocioId: req.negocioId, folio, formaPago: String(forma_pago),
        actor: { usuarioId: req.usuarioId || null, esSoporte: req.esSoporte === true, rol: req.rol || null },
        broadcast: broadcastNegocio,
        // Si al reconsultar a Clip el pago ya estaba hecho, se avisa igual que
        // en la reconciliación de Clip.
        alPagoConfirmado: (negocioId, folioPagado) => {
          broadcastNegocio(negocioId, { tipo: 'pago_confirmado', pedidoId: folioPagado, proveedor: 'clip' });
          autoemitirReciboSilencioso(negocioId, folioPagado, 'reconsulta_al_pasar_a_presencial').catch(() => {});
        },
      });
      return res.status(r.http).json(r.cuerpo);
    } catch (e) {
      console.error(`[PATCH /api/admin/pedido/:folio/pago] ${folio}: ${e.message}`);
      return res.status(500).json({ error: 'No se pudo cambiar la forma de pago' });
    }
  }
  // Ya se pasó a cobro en persona: solo efectivo o terminal, y la etiqueta,
  // el tipo y la marca cambian juntos (corrección 4 de la revisión de P1).
  if (situacion?.liberado_a_presencial) {
    try {
      const r = await atenderCambioDeFormaEnPedidoLiberado({
        negocioId: req.negocioId, folio, formaPago: String(forma_pago),
        actor: { usuarioId: req.usuarioId || null, esSoporte: req.esSoporte === true, rol: req.rol || null },
        broadcast: broadcastNegocio,
      });
      if (r) return res.status(r.http).json(r.cuerpo);
    } catch (e) {
      console.error(`[PATCH /api/admin/pedido/:folio/pago] ${folio} (liberado): ${e.message}`);
      return res.status(500).json({ error: 'No se pudo cambiar la forma de pago' });
    }
  }
  if (situacion && seCobraEnMostrador(situacion)) {
    return res.status(409).json({ error: 'Este pedido no está cobrado: usa «Cobrar» para registrar el pago', codigo: 'PEDIDO_POR_COBRAR' });
  }
  // Salir de dólares quita su detalle y su cambio en la misma escritura: sin
  // dólares no hubo cambio en pesos que descontar del cajón.
  let desdeDolares = null;
  if (esFormaDolares(situacion?.forma_pago)) {
    try { desdeDolares = await salirDeDolares(req.negocioId, folio, forma_pago); }
    catch (e) {
      console.error(`[PATCH /api/admin/pedido/:folio/pago] ${folio} (desde dólares): ${e.message}`);
      return res.status(500).json({ error: 'No se pudo cambiar la forma de pago' });
    }
  }
  const ok = desdeDolares ? true : await actualizarFormaPago(folio, forma_pago, req.negocioId);
  if (!ok) return res.status(404).json({ error: 'Pedido no encontrado' });
  // Actualizar en memoria si el pedido sigue activo
  const { obtenerPedidoPorId } = await import('./orders/orderManager.js');
  const p = obtenerPedidoPorId(folio, req.negocioId);
  if (p) {
    p.forma_pago = forma_pago;
    if (desdeDolares) { delete p.pago_dolares; p.cambio = 0; }
  }
  broadcastNegocio(req.negocioId, { tipo: 'actualizar_pago', id: folio, forma_pago,
    ...(desdeDolares ? { pago_dolares: null, cambio: 0 } : {}) });
  res.json({ ok: true });
});

// Cancelar pedido activo — solo admin
app.post('/api/admin/pedido/:folio/cancelar', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { folio } = req.params;
  const { motivo } = req.body;
  if (!motivo?.trim()) return res.status(400).json({ error: 'Motivo requerido' });
  const ok = await cancelarPedidoActivo(folio, motivo.trim(), req.negocioId, req.usuarioId);
  if (!ok) return res.status(404).json({ error: 'Pedido no encontrado' });
  // Se quita del tablero en tiempo real, pero la fila se CONSERVA como
  // 'cancelado' con motivo y quién (antes eliminarPedido la borraba).
  retirarPedidoDeMemoria(folio, req.negocioId);
  broadcastNegocio(req.negocioId, { tipo: 'cancelar_pedido', id: folio, motivo });
  console.log(`[Panel] Pedido ${folio} CANCELADO — ${motivo} usuario=${req.usuarioId || '-'}`);
  // Rewards — revertir puntos del folio (fire-and-forget, nunca bloquea)
  revertirMovimientosFolio(folio, req.negocioId).catch(e =>
    console.error(`[Rewards] Error en reverso al cancelar ${folio}:`, e.message)
  );
  res.json({ ok: true });
});

// Registrar devolución en pedido entregado — solo admin
app.post('/api/admin/pedido/:folio/devolucion', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { folio } = req.params;
  const { monto, motivo } = req.body;
  if (!monto || parseFloat(monto) <= 0) return res.status(400).json({ error: 'Monto inválido' });
  if (!motivo?.trim()) return res.status(400).json({ error: 'Motivo requerido' });
  const ok = await registrarDevolucion(
    folio, parseFloat(monto), motivo.trim(), req.negocioId, req.usuarioId);
  if (!ok) return res.status(404).json({ error: 'Pedido no encontrado' });
  broadcastNegocio(req.negocioId, { tipo: 'devolucion_registrada', id: folio, monto: parseFloat(monto), motivo });
  console.log(`[Panel] Devolución ${folio}: $${monto} — ${motivo}`);
  res.json({ ok: true });
});

// ─── Facturación por negocio ────────────────────────────────────────────────
function responderErrorFacturacion(res, e) {
  if (e instanceof FacturacionError || e instanceof FacturapiNoConfiguradoError || e?.codigo) {
    const body = { error: e.message, codigo: e.codigo };
    if (e.errores) body.errores = e.errores;
    if (e.servicio) body.servicio = e.servicio;
    return res.status(e.status || (e.codigo === 'FACTURAPI_NO_CONFIGURADO' ? 409 : 400)).json(body);
  }
  console.error('[Facturacion] Error inesperado:', e.message);
  return res.status(500).json({ error: 'No se pudo completar la operación de facturación.' });
}

app.get('/api/admin/facturacion/estado', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try { res.json({ ok: true, ...(await estadoFacturacionNegocio(req.negocioId)) }); }
  catch (e) { responderErrorFacturacion(res, e); }
});

app.get('/api/admin/facturacion/recibos', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    res.json({
      ok: true,
      ...(await listarRecibosFacturacion(req.negocioId, {
        busqueda: req.query.q,
        estado: req.query.estado,
        limite: req.query.limite,
        offset: req.query.offset,
      })),
    });
  } catch (e) { responderErrorFacturacion(res, e); }
});

// La pantalla sólo sincroniza el recibo que el administrador elige. Cargar el
// listado nunca dispara llamadas remotas ni cambia datos.
app.post('/api/admin/facturacion/recibos/:folio/sincronizar', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const r = await sincronizarRecibo(req.negocioId, req.params.folio);
    if (!r) return res.status(404).json({ error: 'No encontré un recibo para ese folio.' });
    res.json({
      ok: true,
      recibo: {
        folio: r.folio, estado: r.estado, total: Number(r.total),
        url_autofactura: r.url_autofactura, expires_at: r.expires_at,
        factura_id: r.factura_id, uuid: r.uuid,
        error_codigo: r.error_codigo, updated_at: r.updated_at,
      },
    });
  } catch (e) { responderErrorFacturacion(res, e); }
});

// Liga pública nativa de Xabor: no timbra por sí sola; prepara una liga
// idempotente que el cliente puede abrir sin iniciar sesión.
app.post('/api/admin/facturacion/autofacturas/:folio', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const r = await crearOObtenerAutofactura(req.negocioId, req.params.folio);
    res.json({ ok: true, autofactura: { estado: r.estado, folio: r.folio, total: r.total, url: r.url, expiresAt: r.expiresAt } });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.get('/api/admin/facturacion/servicios', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    res.json({ ok: true, ...(await listarServiciosFacturacion(req.negocioId, {
      busqueda: req.query.q, estado: req.query.estado, limite: req.query.limite, offset: req.query.offset,
    })) });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.post('/api/admin/facturacion/servicios', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const r = await emitirFacturaServicio(req.negocioId, req.body || {});
    await registrarBitacoraFacturacion({ negocioId: req.negocioId, ...actorDe(req), accion: 'timbrar_servicio', facturaId: r?.servicio?.factura_id || null, detalle: { estado: r?.estado || null, servicio_id: r?.servicio?.id || null } });
    res.status(201).json({ ok: true, ...r });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.post('/api/admin/facturacion/servicios/:id/reanudar', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try { res.json({ ok: true, ...(await reanudarFacturaServicio(req.negocioId, req.params.id)) }); }
  catch (e) { responderErrorFacturacion(res, e); }
});

app.post('/api/admin/facturacion/servicios/:id/sincronizar', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try { res.json({ ok: true, ...(await reconciliarFacturaServicio(req.negocioId, req.params.id)) }); }
  catch (e) { responderErrorFacturacion(res, e); }
});

// Cancelación de CFDI (solo admin): services/cancelacionCfdi.js.
registrarRutasCancelacionCfdi(app, { requireAdminSeguro, requireModulo, responderError: responderErrorFacturacion });
// Factura global manual (solo admin): services/facturaGlobal.js.
registrarRutasFacturaGlobal(app, { requireAdminSeguro, requireModulo, responderError: responderErrorFacturacion });

app.put('/api/admin/facturacion/credenciales', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  const apiKey = String(req.body?.api_key || '').trim();
  if (apiKey.length < 12) return res.status(400).json({ error: 'La llave de Facturapi no es válida.' });
  try {
    await guardarCredencialesFacturapi(req.negocioId, apiKey, { actorUsuarioId: req.usuarioId || null });
    const ambiente = /^sk_test_/i.test(apiKey) ? 'prueba' : 'produccion';
    await registrarBitacoraFacturacion({ negocioId: req.negocioId, ...actorDe(req), accion: 'vincular_facturapi', detalle: { ambiente } });
    res.json({ ok: true, ambiente });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.delete('/api/admin/facturacion/credenciales', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const quitada = await eliminarCredencialesFacturapi(req.negocioId, { actorUsuarioId: req.usuarioId || null });
    if (quitada) await registrarBitacoraFacturacion({ negocioId: req.negocioId, ...actorDe(req), accion: 'desvincular_facturapi' });
    res.json({ ok: true, quitada });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.put('/api/admin/facturacion/configuracion', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const configuracion = await guardarConfiguracionFacturacion(req.negocioId, {
      ivaTasa: req.body?.iva_tasa,
      autoemitirRecibo: req.body?.autoemitir_recibo,
      serie: req.body?.serie,
      plazoTipo: req.body?.plazo_tipo,
      plazoDias: req.body?.plazo_dias,
      formaTarjeta: req.body?.forma_tarjeta,
      formaMixto: req.body?.forma_mixto,
      formaRappi: req.body?.forma_rappi,
      globalIncluirRappi: req.body?.global_incluir_rappi,
    });
    await registrarBitacoraFacturacion({ negocioId: req.negocioId, ...actorDe(req), accion: 'configuracion', detalle: {
      iva_tasa: configuracion?.iva_tasa ?? null, autoemitir_recibo: configuracion?.autoemitir_recibo ?? null, serie: configuracion?.serie ?? null,
      plazo_tipo: configuracion?.plazo_tipo ?? null, plazo_dias: configuracion?.plazo_dias ?? null,
      forma_tarjeta: configuracion?.forma_tarjeta ?? null, forma_mixto: configuracion?.forma_mixto ?? null,
      forma_rappi: configuracion?.forma_rappi ?? null, global_incluir_rappi: configuracion?.global_incluir_rappi ?? null,
    } });
    res.json({ ok: true, configuracion });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.get('/api/admin/clientes-fiscales', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    res.json({ ok: true, clientes: await listarClientesFiscales(req.negocioId, { busqueda: req.query.q || '', limite: req.query.limite || 100 }) });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.get('/api/admin/clientes-fiscales/por-telefono/:telefono', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try { res.json({ ok: true, clientes: await obtenerClientesFiscalesPorTelefono(req.negocioId, req.params.telefono) }); }
  catch (e) { responderErrorFacturacion(res, e); }
});

app.post('/api/admin/clientes-fiscales', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const b = req.body || {};
    const cliente = await guardarClienteFiscal({
      negocioId: req.negocioId, rfc: b.rfc, razonSocial: b.razon_social,
      regimen: b.regimen, usoCfdi: b.uso_cfdi, cp: b.cp,
      email: b.email, telefono: b.telefono, notas: b.notas,
    });
    if (cliente?.error) return res.status(400).json({ error: cliente.error, codigo: cliente.error });
    res.json({ ok: true, cliente });
  } catch (e) { responderErrorFacturacion(res, e); }
});

// Editar una ficha por su id: cambiar el RFC actualiza la misma ficha en vez
// de crear otra.
app.put('/api/admin/clientes-fiscales/:id', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const b = req.body || {};
    const cliente = await actualizarClienteFiscal(req.negocioId, req.params.id, {
      rfc: b.rfc, razonSocial: b.razon_social, regimen: b.regimen, usoCfdi: b.uso_cfdi,
      cp: b.cp, email: b.email, telefono: b.telefono, notas: b.notas,
    });
    if (!cliente) return res.status(404).json({ error: 'Ficha no encontrada.' });
    if (cliente.error === 'RFC_DUPLICADO') return res.status(409).json({ error: 'Ya hay otra ficha con ese RFC.', codigo: cliente.error });
    if (cliente.error) return res.status(400).json({ error: cliente.error, codigo: cliente.error });
    await registrarBitacoraFacturacion({ negocioId: req.negocioId, ...actorDe(req), accion: 'editar_cliente_fiscal', detalle: { id: cliente.id } });
    res.json({ ok: true, cliente });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.delete('/api/admin/clientes-fiscales/:id', requireAdminSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const ok = await eliminarClienteFiscal(req.negocioId, req.params.id);
    if (!ok) return res.status(404).json({ error: 'Ficha no encontrada.' });
    await registrarBitacoraFacturacion({ negocioId: req.negocioId, ...actorDe(req), accion: 'eliminar_cliente_fiscal', detalle: { id: String(req.params.id).slice(0, 40) } });
    res.json({ ok: true });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.post('/api/facturacion/pedidos/:folio/recibo', requireAuthSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const r = await asegurarReciboPedido(req.negocioId, req.params.folio);
    res.json({ ok: true, recibo: { estado: r.estado, url: r.url_autofactura, clave: r.clave, expiresAt: r.expires_at } });
  } catch (e) { responderErrorFacturacion(res, e); }
});

async function emitirFacturaHttp(req, res, fuente) {
  try {
    const r = await emitirFacturaPedido(req.negocioId, req.params.folio, req.body || {}, { fuente });
    if (!r.yaEmitida) {
      await registrarBitacoraFacturacion({ negocioId: req.negocioId, ...actorDe(req), accion: 'timbrar_venta', folio: req.params.folio, facturaId: r.factura_id, detalle: { fuente } });
    }
    res.json({ ok: true, ya_emitida: r.yaEmitida, factura_id: r.factura_id, folio_fiscal: r.uuid });
  } catch (e) {
    // El CFDI ya existe en este caso; conservar sus identificadores permite
    // descargarlo aunque solo haya fallado el guardado de la ficha fiscal.
    if (e?.codigo === 'FICHA_NO_GUARDADA') {
      return res.status(e.status || 207).json({
        error: e.message,
        codigo: e.codigo,
        factura_id: e.facturaId || null,
        folio_fiscal: e.uuid || null,
      });
    }
    responderErrorFacturacion(res, e);
  }
}

// Timbrar es solo del admin, también desde Mesas (decisión de Mario,
// 23-oct). La caja entrega la liga de autofactura, no timbra. El servidor
// vuelve a comprobar negocio, estado y total: el folio del navegador no
// autoriza nada.
app.post('/api/facturacion/pedidos/:folio/emitir', requireAdminSeguro, requireModulo('facturacion'),
  (req, res) => emitirFacturaHttp(req, res, req.body?.fuente === 'restaurante' ? 'restaurante' : 'panel'));

// Compatibilidad con el botón existente del Historial.
app.post('/api/admin/pedido/:folio/factura', requireAdminSeguro, requireModulo('facturacion'),
  (req, res) => emitirFacturaHttp(req, res, 'panel'));

// Liga y QR de autofactura de una venta, para entregarla en el mostrador
// (botón «Factura» del tablero). Abierta también a la caja: decisión de
// Mario, 21-oct. Solo prepara la liga; no emite ni cobra.
app.post('/api/facturacion/pedidos/:folio/autofactura', requireAuthSeguro, requireModulo('facturacion'), async (req, res) => {
  try {
    const r = await crearOObtenerAutofactura(req.negocioId, req.params.folio);
    if (!r?.url) return res.status(409).json({ error: 'Esta venta no tiene liga de facturación disponible.', codigo: 'AUTOFACTURA_SIN_URL' });
    res.json({ ok: true, autofactura: {
      estado: r.estado, folio: r.folio, total: r.total, url: r.url, expiresAt: r.expiresAt, qr: generarMatrizQr(r.url),
    } });
  } catch (e) { responderErrorFacturacion(res, e); }
});

app.get('/api/facturacion/pedidos/:folio/estado', requireAuthSeguro, requireModulo('facturacion'), async (req, res) => {
  try { res.json({ ok: true, recibo: await sincronizarRecibo(req.negocioId, req.params.folio) }); }
  catch (e) { responderErrorFacturacion(res, e); }
});

// PDF y XML de un CFDI del negocio, reenvío por correo y bitácora:
// services/facturacionDocumentos.js.
registrarRutasDocumentosFactura(app, { requireAdminSeguro, requireAuthSeguro, requireModulo, responderError: responderErrorFacturacion });

// Conversaciones WhatsApp
app.get('/api/conversaciones', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  const lista = await obtenerConversacionesRecientes(req.negocioId, 20);
  try {
    // Las de revisión entran TODAS (hasta 100, las más nuevas primero) y se
    // ordenan junto con las recientes por su último mensaje: ver
    // bandejaChats.js para el incidente del 3-oct-2026 que esto corrige.
    const {rows:revisiones}=await pool.query(`SELECT c.telefono,m.nombre,m.texto,m.direccion,m.timestamp,true AS "requiereRevision"
      FROM whatsapp_conversaciones c LEFT JOIN LATERAL
        (SELECT nombre,texto,direccion,timestamp FROM mensajes WHERE negocio_id=c.negocio_id AND telefono=c.telefono ORDER BY id DESC LIMIT 1) m ON true
      WHERE c.negocio_id=$1 AND c.requiere_revision ORDER BY c.actualizado_at DESC LIMIT 100`,[req.negocioId]);
    res.json(ordenarBandejaChats(revisiones, lista));
  } catch(e) { console.error('[wa-continuidad] bandeja:',e.message);res.status(503).json({error:'No se pudo consultar el estado de las conversaciones.'}); }
});

app.get('/api/conversacion/:telefono', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  const msgs = await obtenerConversacion(req.params.telefono, req.negocioId);
  res.json(msgs);
});

// Enviar mensaje manual desde el panel (link de pago, etc.)
// Fix de seguridad: antes enviarMensaje() se llamaba sin credenciales,
// usando siempre el caché global (hardcodeado a Nonna Maye) o env vars --
// CUALQUIER negocio con el módulo whatsapp habilitado habría enviado por
// el número real de Nonna Maye. Ahora se resuelven credenciales propias
// del negocio de sesión; sin ellas, el envío se rechaza (409) y nunca se
// intenta -- nunca hay fallback a Nonna Maye ni a env vars para este envío
// manual desde el panel.
app.post('/api/send-message', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  const { telefono, mensaje } = req.body;
  if (!telefono || !mensaje) {
    return res.status(400).json({ error: 'Se requiere telefono y mensaje' });
  }
  const credenciales = await obtenerCredencialesWhatsappNegocio(req.negocioId);
  if (!credenciales) {
    return res.status(409).json({ error: 'WhatsApp no configurado para este negocio' });
  }
  try {
    const atencion=await resolverIntervencionHumana({db:pool,negocioId:req.negocioId,telefono,
      texto:mensaje,modo:req.body.modoAtencion || 'auto'});
    if(!atencion.ok)return res.status(409).json({error:atencion.codigo==='MODO_INVALIDO'
      ?'Elige un modo de atención válido.':'No hay un formulario de pedido vigente. Usa atención personal.'});
    await enviarMensaje(telefono, mensaje, credenciales);
    console.log(`[Panel] Mensaje manual enviado a ${telefono}: ${mensaje.slice(0, 60)}`);
    // Guardar y emitir al panel
    const msgGuardado = await guardarMensaje(telefono, null, 'saliente', mensaje, req.negocioId, 'humano');
    if (msgGuardado) broadcastNegocio(req.negocioId, { tipo: 'nuevo_mensaje', mensaje: msgGuardado });
    // La atención personal toma el chat. La ayuda sobre un formulario
    // vigente conserva su capacidad: la confirmación sigue siendo única.
    // El mensaje ya salió; una falla del takeover no se reporta como reenvío.
    try {
      if (atencion.modo==='manual' && await activarTakeoverHumano(telefono, req.negocioId, HUMAN_TAKEOVER_MINUTOS)) {
        broadcastNegocio(req.negocioId, { tipo: 'takeover_humano_activo',
          telefono: `***${String(telefono).slice(-4)}`, minutos: HUMAN_TAKEOVER_MINUTOS });
      }
    } catch (e) { console.warn(`[Panel] No se pudo callar al bot tras el mensaje manual: ${e.message}`); }
    res.json({ ok: true, modoAtencion:atencion.modo });
  } catch (error) {
    console.error('[Panel] Error al enviar mensaje:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Historial de pedidos cerrados. ?periodo=hoy|ayer|7|30 o
// ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD traen esos días operativos del negocio
// (lo que pide el panel; el «hoy» lo decide el servidor con la zona del
// negocio). Sin nada, los últimos 100 por hora de venta.
app.get('/api/historial', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { periodo } = req.query;
  let { desde, hasta } = req.query;
  try {
    if (periodo || desde || hasta) {
      const tz = await zonaHorariaNegocio(req.negocioId);
      if (periodo) {
        const rango = rangoDePeriodo(periodo, fechaOperativaHoy(tz));
        if (!rango) return res.status(400).json({ error: 'Periodo no válido' });
        ({ desde, hasta } = rango);
      }
      const error = errorDeRango(desde, hasta);
      if (error) return res.status(400).json({ error });
      return res.json(await obtenerHistorialPedidos({ negocioId: req.negocioId, desde, hasta, tz }));
    }
    res.json(await obtenerHistorialPedidos({ negocioId: req.negocioId, limite: 100 }));
  } catch (e) {
    console.error('[Historial] Error:', e.message);
    res.status(500).json({ error: 'No se pudo cargar el historial' });
  }
});

// POS — Ventas (solo admin)
// Medianoche del día operativo EN LA ZONA DEL NEGOCIO. El contenedor corre en
// UTC, así que esto no puede salir del reloj del proceso: sale de la zona que
// el negocio eligió en Config -> Operación.
const inicioDelDiaDelNegocio = (tz) => inicioDelDiaEn(tz);

app.get('/api/ventas', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { desde, hasta } = req.query;
  const d = desde || inicioDelDiaDelNegocio(await zonaHorariaNegocio(req.negocioId)).toISOString();
  const h = hasta || new Date().toISOString();
  const ventas = await obtenerVentas(d, h, req.negocioId);
  res.json(ventas);
});

app.get('/api/ventas/resumen', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { desde, hasta } = req.query;
  const d = desde || inicioDelDiaDelNegocio(await zonaHorariaNegocio(req.negocioId)).toISOString();
  const h = hasta || new Date().toISOString();
  const resumen = await obtenerResumenVentas(d, h, req.negocioId);
  res.json(resumen);
});

// Reportes → Ventas: tarjeta, desglose, tabla y CSV de UNA sola consulta y con
// UNA definición de venta (services/reporteVentas.js). Los días se cortan con
// la zona del negocio: el panel manda días (AAAA-MM-DD) o un periodo, nunca
// instantes de su propio reloj. El negocio sale de la sesión, nunca del query.
app.get('/api/reportes/ventas', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  try {
    const tz = await zonaHorariaNegocio(req.negocioId);
    const hoy = fechaOperativaHoy(tz);
    const rango = rangoDeReporte({
      periodo: req.query.periodo, desde: req.query.desde, hasta: req.query.hasta,
    }, hoy);
    if (rango.error) return res.status(400).json({ error: rango.error });
    // Transacciones por página (50); `todas=1` trae todas para el CSV.
    const pag = paginaDeReporte({ pagina: req.query.pagina, todas: req.query.todas });
    if (pag.error) return res.status(400).json({ error: pag.error });
    res.json(await obtenerReporteVentas({
      negocioId: req.negocioId, desde: rango.desde, hasta: rango.hasta, tz, hoy,
      pagina: pag.pagina, todas: pag.todas,
    }));
  } catch (e) {
    console.error('[Reportes] ventas:', e.message);
    res.status(500).json({ error: 'No se pudo cargar el reporte de ventas' });
  }
});

// Reportes → Ventas, colonias: «Unir», «Son distintas» y «Deshacer» del
// administrador (services/coloniasVariantes.js). Solo cambia cómo se agrupa el
// reporte; los pedidos no se tocan. El negocio sale de la sesión.
app.post('/api/reportes/colonias/decisiones', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  try {
    const r = await guardarDecisionColonias(req.negocioId, req.body || {});
    if (r.error) return res.status(r.code === 'DEMASIADAS_DECISIONES' ? 409 : 400).json({ error: r.error, code: r.code });
    res.json({ ok: true, decisiones: r.decisiones });
  } catch (e) {
    console.error('[Reportes] decisión de colonias:', e.message);
    res.status(500).json({ error: 'No se pudo guardar la decisión' });
  }
});

// ─── Fondo de caja ────────────────────────────────────────────────────────────
// El día operativo lo resuelve fechaOperativaHoy(tz) de cortesCaja.js, que ya
// era por negocio: aquí no había que inventar una segunda versión.

// Registrar o CORREGIR el fondo. Antes era INSERT ... DO NOTHING: corregirlo
// respondía "Fondo registrado" y la base no cambiaba. Ahora un fondo distinto
// al guardado exige motivo y queda en caja_correcciones. Un día cerrado no se
// toca: eso reescribiría un arqueo firmado.
app.post('/api/caja/fondo', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const r = await fijarFondoCaja(req.negocioId, {
      monto: req.body?.monto, fecha: req.body?.fecha || null,
      motivo: req.body?.motivo ?? null, usuarioId: req.usuarioId || null });
    res.json({ ok: true, ...r });
  } catch (e) {
    const status = CODIGOS_HTTP_CORRECCION[e.code];
    if (status) return res.status(status).json({ error: e.message, code: e.code });
    console.error('[Caja] fondo:', e.message);
    res.status(500).json({ error: 'No pudimos guardar el fondo' });
  }
});

app.get('/api/caja/fondo', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  const tz = await zonaHorariaNegocio(req.negocioId);
  const fecha = esFechaValida(req.query?.fecha) ? req.query.fecha : fechaOperativaHoy(tz);
  const registro = await obtenerFondoCaja(fecha, req.negocioId);
  res.json({ fecha, fondo: registro ? parseFloat(registro.fondo) : null });
});

// ─── Menú — endpoints ────────────────────────────────────────────────────────
// Lectura del menú: también la usa la estación de meseros para tomar la orden
// (mismo modal de modificadores). Sigue siendo SOLO lectura del propio
// negocio; editar el menú continúa reservado a las rutas /api/admin/menu.
app.get('/api/menu', requireOperacionRestaurante, requireModulo('menu'), async (req, res) => {
  const menu = await obtenerMenuCompleto(req.negocioId);
  // El menú es operativo y cambia durante el servicio. Evita que una
  // respuesta vacía transitoria quede reutilizada por el navegador.
  res.set('Cache-Control', 'private, no-store');
  // Fase 2.4: con `envio_solo_como_cargo`, la captura ya no ofrece el envío
  // como producto (se cobra en el campo de envío). El editor del Menú lee
  // /api/admin/menu y lo sigue viendo.
  res.json(await envioSoloComoCargo(req.negocioId) ? menuSinEnvios(menu) : menu);
});

app.get('/api/admin/menu', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const menu = await obtenerMenuParaEditor(req.negocioId);
    res.json(menu);
  } catch (e) {
    console.error('[API] GET /api/admin/menu:', e.message);
    res.status(500).json({ error: 'No se pudo cargar el Menú' });
  }
});

app.post('/api/admin/menu/categorias', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  const cat = await crearCategoria(req.body.nombre, req.negocioId);
  res.json(cat);
});

app.patch('/api/admin/menu/categorias/:id', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  await actualizarCategoria(req.params.id, req.body, req.negocioId);
  res.json({ ok: true });
});

app.delete('/api/admin/menu/categorias/:id', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  await eliminarCategoria(req.params.id, req.negocioId);
  res.json({ ok: true });
});

app.post('/api/admin/menu/productos', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  try {
    const prod = await crearProducto(req.body, req.negocioId);
    res.json(prod);
  } catch (e) {
    if (e.message?.includes('no encontrada') || e.message?.includes('no encontrado')) {
      return res.status(404).json({ error: e.message });
    }
    if (e.message?.includes('no pertenece al negocio actual')) {
      return res.status(403).json({ error: e.message });
    }
    if (e.message === 'tipo de producto inválido') return res.status(400).json({ error: 'Tipo de producto inválido' });
    console.error('[POST /api/admin/menu/productos] Error:', e.message);
    res.status(500).json({ error: 'Error al crear el producto' });
  }
});

app.patch('/api/admin/menu/productos/:id', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  try {
    await actualizarProducto(req.params.id, req.body, req.negocioId);
    res.json({ ok: true });
  } catch (e) {
    if (e.message?.includes('no encontrada') || e.message?.includes('no encontrado')) {
      return res.status(404).json({ error: e.message });
    }
    if (e.message?.includes('no pertenece al negocio actual')) {
      return res.status(403).json({ error: e.message });
    }
    if (e.message === 'tipo de producto inválido') return res.status(400).json({ error: 'Tipo de producto inválido' });
    console.error('[PATCH /api/admin/menu/productos/:id] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el producto' });
  }
});

// ─── Foto del producto ─────────────────────────────────────────────────────
// Misma infraestructura de imágenes que el menú automático de WhatsApp
// (validación por magic bytes, compresión, almacenamiento local/R2): ver
// src/services/imagenesProducto.js. Subir y borrar van SIEMPRE filtrados
// por el negocio de la sesión; servir la foto es público a propósito
// (la tienda en línea la muestra a cualquier visitante).
app.post('/api/admin/menu/productos/:id/imagen', resolverNegocioSeguro('admin'), requireModulo('menu'),
  rateLimitMiddleware(req => `producto-imagen:${req.negocioId}`, 30, 60 * 1000),
  async (req, res) => {
    const { base64, filename } = req.body || {};
    if (typeof base64 !== 'string' || !base64.trim()) {
      return res.status(400).json({ error: 'No recibimos ninguna imagen' });
    }
    let buffer;
    try { buffer = Buffer.from(base64, 'base64'); }
    catch { return res.status(400).json({ error: 'La imagen no se pudo leer' }); }
    if (buffer.length > productoImagenMaximoBytes()) {
      return res.status(413).json({ error: `La imagen pesa más de ${Math.round(productoImagenMaximoBytes() / 1024 / 1024)} MB` });
    }
    try {
      const r = await guardarImagenProducto(req.negocioId, req.params.id, buffer, filename);
      if (!r.ok) return res.status(r.codigo || 400).json({ error: r.error });
      res.json({ ok: true, imagen: r.url });
    } catch (e) {
      console.error('[ImagenProducto] subir:', e.message);
      res.status(500).json({ error: 'No pudimos guardar la foto del producto' });
    }
  });

app.delete('/api/admin/menu/productos/:id/imagen', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  try {
    const r = await eliminarImagenProducto(req.negocioId, req.params.id);
    if (!r.ok) return res.status(r.codigo || 400).json({ error: r.error });
    res.json({ ok: true, imagen: null });
  } catch (e) {
    console.error('[ImagenProducto] eliminar:', e.message);
    res.status(500).json({ error: 'No pudimos quitar la foto del producto' });
  }
});

// Servir la foto. Público: es contenido de catálogo, el mismo que ya se ve
// en la tienda en línea. Solo resuelve por id de producto y solo devuelve la
// imagen -- nunca datos del negocio. Una referencia rota responde 404 y el
// catálogo se ve sin foto, jamás con un error.
app.get('/img/producto/:id', async (req, res) => {
  try {
    const imagen = await leerImagenProducto(req.params.id);
    if (!imagen) return res.status(404).end();
    res.setHeader('Content-Type', imagen.mimeType);
    // La URL trae la huella de la versión (?v=): al cambiar la foto cambia
    // la URL, así que este caché largo nunca sirve una foto vieja.
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(imagen.buffer);
  } catch (e) {
    console.error('[ImagenProducto] servir:', e.message);
    res.status(404).end();
  }
});

// ─── Importar menú desde PDF (Fase 1: PDF nativo con texto) ──────────────────
async function excluirImportacionIAEnBasico(req, res, next) {
  try {
    if (await consultarEstadoComercialBasico(req.negocioId)) {
      return res.status(403).json({ codigo: 'funcion_no_incluida', error: 'La importación con IA no está incluida en Xabor Básico.' });
    }
  } catch (e) {
    if (e.code === '42P01') {
      const { rows: [r] } = await pool.query("SELECT to_regclass('public.solicitudes_registro_basico') AS tabla");
      if (r?.tabla === null) return next();
    }
    return res.status(503).json({ error: 'No se pudo comprobar el acceso a la importación.' });
  }
  next();
}
// ANÁLISIS: recibe el PDF (base64), extrae texto por página, lo pasa a la IA
// (structured output) y devuelve un DRAFT comparado contra el menú REAL del
// negocio. NO escribe NADA en menu_* — cero cambios al catálogo aquí.
app.post('/api/admin/menu/importar-pdf', resolverNegocioSeguro('admin'), requireModulo('menu'), excluirImportacionIAEnBasico,
  rateLimitMiddleware(req => `menu-import:${req.negocioId}`, 6, 60 * 1000),
  async (req, res) => {
    const { base64 } = req.body || {};
    if (typeof base64 !== 'string' || !base64.trim()) {
      return res.status(400).json({ error: 'No recibimos ningún PDF' });
    }
    let buffer;
    try { buffer = Buffer.from(base64, 'base64'); }
    catch { return res.status(400).json({ error: 'El PDF no se pudo leer' }); }
    if (buffer.length > LIMITE_PDF_BYTES) {
      return res.status(413).json({ error: `El PDF pesa más de ${Math.round(LIMITE_PDF_BYTES / 1024 / 1024)} MB. Comprímelo o divídelo.` });
    }
    const val = await validarPdfReal(buffer);
    if (!val.valido) {
      if (val.motivo === 'mime_invalido') return res.status(415).json({ error: 'El archivo no es un PDF válido.' });
      if (val.motivo === 'tamano_excedido') return res.status(413).json({ error: 'El PDF es demasiado grande.' });
      return res.status(400).json({ error: 'El PDF está vacío o dañado.' });
    }
    try {
      const { paginas } = await extraerTextoPorPagina(buffer);
      const jsonIA = await extraerMenuConIA(paginas, { resolverApiKey: () => getIntegracion('anthropic_api_key') });
      const draft = validarYnormalizarDraft(jsonIA);
      const menuActual = await obtenerMenuCompleto(req.negocioId);
      const comparado = compararConMenuActual(draft, menuActual);
      res.json({ ok: true, ...comparado });
    } catch (e) {
      if (e.codigo === 'PDF_REQUIERE_VISION') {
        return res.status(422).json({ ok: false, codigo: 'PDF_REQUIERE_VISION',
          error: 'Este menú parece estar formado por imágenes. La importación de menús escaneados estará disponible en el siguiente paso.' });
      }
      if (e.codigo === 'PDF_ILEGIBLE') {
        return res.status(400).json({ ok: false, codigo: 'PDF_ILEGIBLE', error: 'No pudimos leer el PDF. ¿Está dañado?' });
      }
      if (e.codigo === 'MENU_DEMASIADO_GRANDE') {
        return res.status(422).json({ ok: false, codigo: 'MENU_DEMASIADO_GRANDE',
          error: 'El menú es demasiado grande para analizarlo completo de una sola vez. Prueba con un archivo más pequeño o dividido.' });
      }
      if (e.codigo === 'IA_OUTPUT_INVALIDO' || e.codigo === 'IA_ERROR') {
        console.error('[importar-pdf IA]', e.message);
        return res.status(502).json({ ok: false, codigo: e.codigo, error: 'No pudimos analizar el menú en este momento. Intenta de nuevo.' });
      }
      console.error('[importar-pdf]', e.message);
      res.status(500).json({ error: 'No pudimos analizar el PDF.' });
    }
  });

// CONFIRMACIÓN: el draft viene del navegador y NO es confiable. Revalida
// server-side (negocio de la sesión, schema, precios, decisiones, cross-tenant)
// y persiste de forma ATÓMICA (una transacción; ROLLBACK total ante error).
app.post('/api/admin/menu/importar-pdf/confirmar', resolverNegocioSeguro('admin'), requireModulo('menu'), excluirImportacionIAEnBasico,
  rateLimitMiddleware(req => `menu-import-confirmar:${req.negocioId}`, 12, 60 * 1000),
  async (req, res) => {
    const plan = req.body?.plan;
    try {
      // Ids de productos que SÍ son de este negocio (para 'actualizar' seguro).
      const menuActual = await obtenerMenuCompleto(req.negocioId);
      const idsNegocio = new Set();
      for (const c of menuActual) for (const p of (c.productos || [])) idsNegocio.add(Number(p.id));
      const { acciones, errores } = revalidarConfirmacion(plan, idsNegocio);
      const resumen = await importarMenuAtomico(req.negocioId, acciones);
      res.json({ ok: true, resumen, avisos: errores });
    } catch (e) {
      if (e.codigo === 'PRECIO_FALTANTE') return res.status(400).json({ codigo: 'PRECIO_FALTANTE', error: `${e.message}. Corrige el precio o desmárcalo antes de importar.` });
      if (e.codigo === 'PLAN_INVALIDO') return res.status(400).json({ error: 'El plan de importación es inválido.' });
      if (e.codigo === 'PLAN_IMPORTACION_INVALIDO') return res.status(400).json({ codigo: 'PLAN_IMPORTACION_INVALIDO', error: `${e.message}. Revisa los modificadores antes de importar.` });
      if (e.codigo === 'NADA_QUE_IMPORTAR') return res.status(400).json({ error: 'No hay productos válidos para importar.', avisos: e.errores || [] });
      if (e.codigo === 'CROSS_TENANT') return res.status(403).json({ error: 'Un producto a actualizar no pertenece a este negocio.' });
      console.error('[importar-pdf/confirmar]', e.message);
      res.status(500).json({ error: 'No pudimos importar el menú. No se guardó nada.' });
    }
  });

app.delete('/api/admin/menu/productos/:id', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  await eliminarProducto(req.params.id, req.negocioId);
  res.json({ ok: true });
});

app.post('/api/admin/menu/productos/:id/duplicar', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  try {
    const copia = await duplicarProducto(req.params.id, req.negocioId);
    res.json(copia);
  } catch (e) {
    if (e.message?.includes('no encontrado')) return res.status(404).json({ error: e.message });
    console.error('[POST /api/admin/menu/productos/:id/duplicar] Error:', e.message);
    res.status(500).json({ error: 'Error al duplicar el producto' });
  }
});

// ─── Modificadores — endpoints ───────────────────────────────────────────────
app.get('/api/admin/menu/productos/:id/modificadores', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  const grupos = await obtenerModificadoresProducto(parseInt(req.params.id), req.negocioId);
  res.json(grupos);
});

app.post('/api/admin/menu/productos/:id/modificadores/grupos', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  try {
    const grupo = await crearGrupoModificador(parseInt(req.params.id), req.body, req.negocioId);
    res.json(grupo);
  } catch (e) {
    if (e.message?.includes('no encontrado')) {
      return res.status(404).json({ error: e.message });
    }
    if (e.message?.includes('no pertenece al negocio actual')) {
      return res.status(403).json({ error: e.message });
    }
    console.error('[POST /api/admin/menu/productos/:id/modificadores/grupos] Error:', e.message);
    res.status(500).json({ error: 'Error al crear el grupo de modificadores' });
  }
});

app.patch('/api/admin/menu/modificadores/grupos/:id', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  await actualizarGrupoModificador(parseInt(req.params.id), req.body, req.negocioId);
  res.json({ ok: true });
});

app.delete('/api/admin/menu/modificadores/grupos/:id', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  await eliminarGrupoModificador(parseInt(req.params.id), req.negocioId);
  res.json({ ok: true });
});

app.post('/api/admin/menu/modificadores/grupos/:id/opciones', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  try {
    const opcion = await crearOpcionModificador(parseInt(req.params.id), req.body, req.negocioId);
    res.json(opcion);
  } catch (e) {
    if (e.message?.includes('no encontrado')) {
      return res.status(404).json({ error: e.message });
    }
    if (e.message?.includes('no pertenece al negocio actual')) {
      return res.status(403).json({ error: e.message });
    }
    console.error('[POST /api/admin/menu/modificadores/grupos/:id/opciones] Error:', e.message);
    res.status(500).json({ error: 'Error al crear la opción de modificador' });
  }
});

app.patch('/api/admin/menu/modificadores/opciones/:id', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  await actualizarOpcionModificador(parseInt(req.params.id), req.body, req.negocioId);
  res.json({ ok: true });
});

app.delete('/api/admin/menu/modificadores/opciones/:id', resolverNegocioSeguro('admin'), requireModulo('menu'), async (req, res) => {
  await eliminarOpcionModificador(parseInt(req.params.id), req.negocioId);
  res.json({ ok: true });
});

// ─── Push Notifications — endpoints ─────────────────────────────────────────
app.get('/api/push/vapid-public-key', (req, res) => {
  if (!VAPID_PUBLIC) return res.status(503).json({ error: 'Push no configurado' });
  res.json({ key: VAPID_PUBLIC });
});

// negocioId (Auditoría P0 complementaria, push): SIEMPRE de req.negocioId
// (requireAuthSeguro ya validó sesión + membresía + negocio activo) --
// cualquier negocio_id que el body pudiera traer se ignora por completo,
// nunca se lee. Chequeo explícito de negocio activo aquí también, además
// del que ya hace el middleware, para no depender solo de esa cadena.
app.post('/api/push/subscribe', requireAuthSeguro, async (req, res) => {
  const { endpoint, keys } = req.body;
  if (!endpoint || !keys?.auth || !keys?.p256dh) {
    return res.status(400).json({ error: 'Suscripción inválida' });
  }
  if (!(await negocioEstaActivo(req.negocioId))) {
    return res.status(403).json({ error: 'Negocio suspendido o inactivo' });
  }
  try {
    await guardarSuscripcionPush({ endpoint, auth: keys.auth, p256dh: keys.p256dh }, req.negocioId);
    res.json({ ok: true });
  } catch (e) {
    console.error('[Push] Error guardando suscripción:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Borra únicamente si el endpoint pertenece al negocio de la sesión --
// nunca borra una suscripción de otro negocio aunque el endpoint llegara
// a coincidir (eliminarSuscripcionPush ya lo valida con AND negocio_id).
app.delete('/api/push/subscribe', requireAuthSeguro, async (req, res) => {
  const { endpoint } = req.body;
  if (!endpoint) return res.status(400).json({ error: 'endpoint requerido' });
  await eliminarSuscripcionPush(endpoint, req.negocioId).catch(() => {});
  res.json({ ok: true });
});

// Corte de caja — disponible para staff (resumen del día por forma de pago)
// Aislamiento completo por negocio (migración 009): ventas, resumen y
// fondo de caja se filtran/escriben con req.negocioId. caja_fondos ahora
// tiene UNIQUE(negocio_id, fecha) en vez de UNIQUE(fecha) global — dos
// negocios pueden tener cada uno su propio fondo el mismo día sin
// pisarse. Ver migrations/009_caja_fondos_por_negocio*.
// ─── Cortes de caja (V1: cierres históricos) ───────────────────────────────
//
// El corte de un día ABIERTO se calcula vivo; el de un día CERRADO se lee del
// snapshot y no se recalcula jamás. Esa distinción es todo el módulo: la
// respuesta trae `cerrado: true|false` para que la pantalla nunca presente un
// resumen vivo como si fuera un arqueo firmado.
app.get('/api/corte-caja', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const tz = await zonaHorariaNegocio(req.negocioId);
    const fecha = esFechaValida(req.query.fecha) ? req.query.fecha : fechaOperativaHoy(tz);
    const cerrado = await obtenerCorteCerrado(req.negocioId, fecha);
    if (cerrado) {
      const s = cerrado.snapshot_json || {};
      return res.json({
        cerrado: true, fecha_operativa: fecha, timezone: tz, folio: cerrado.folio,
        cerrado_at: cerrado.cerrado_at, usuario: cerrado.usuario_nombre || null,
        fondo_inicial: Number(cerrado.fondo_inicial),
        ventas_totales: Number(cerrado.ventas_totales),
        ventas_efectivo: Number(cerrado.ventas_efectivo),
        ventas_tarjeta: Number(cerrado.ventas_tarjeta),
        ventas_enlace: Number(cerrado.ventas_enlace),
        ventas_otros: Number(cerrado.ventas_otros),
        entradas: Number(cerrado.entradas), retiros: Number(cerrado.retiros),
        gastos: Number(cerrado.gastos), devoluciones_efectivo: Number(cerrado.devoluciones_efectivo),
        efectivo_esperado: Number(cerrado.efectivo_esperado),
        efectivo_contado: cerrado.efectivo_contado === null ? null : Number(cerrado.efectivo_contado),
        diferencia: Number(cerrado.diferencia), nota: cerrado.nota,
        pedidos_count: cerrado.pedidos_count, cancelaciones_count: cerrado.cancelaciones_count,
        devoluciones_total: Number(cerrado.devoluciones_total),
        // Informativos (088): ya incluidos en ventas_totales; un corte
        // cerrado ANTES de esta migración simplemente los trae en 0 -- no se
        // reconstruyen retroactivamente (invariante: un corte cerrado nunca
        // se recalcula).
        descuento_manual: Number(cerrado.descuento_manual) || 0,
        descuento_promocional: Number(cerrado.descuento_promocional) || 0,
        rewards_canjeados: Number(cerrado.rewards_canjeados) || 0,
        pendiente: s.pendiente || { num: 0, total: 0 },
        detalle_formas: s.detalle_formas || {}, pedidos: s.pedidos || [],
        movimientos: s.movimientos || [], cobros_dias_anteriores: s.cobros_dias_anteriores || [],
        reporte_financiero: s.reporte_financiero || null,
        // Pagos en línea que alguien tiene que revisar (cobro tras pasar a
        // efectivo, pago de un pedido cancelado): se congelan con el corte.
        alertas_pago: Array.isArray(s.alertas_pago) ? s.alertas_pago : [],
        // Del snapshot (sin columna propia). Un corte cerrado antes de que
        // existieran no los trae y se leen en cero: no se reconstruyen.
        ventas_plataformas: Number(s.ventas_plataformas) || 0,
        plataformas: Array.isArray(s.plataformas) ? s.plataformas : [],
        // Dólares (125): solo cortes cerrados desde entonces los traen.
        ventas_dolares: Number(s.ventas_dolares) || 0,
        dolares: s.dolares && typeof s.dolares === 'object' ? s.dolares : null,
        arqueo_dolares: s.arqueo_dolares || null,
        propinas_tarjeta: Number(s.propinas_tarjeta) || 0,
        propinas_tarjeta_en_efectivo: s.propinas_tarjeta_en_efectivo === true,
        propinas_pagadas_efectivo: Number(s.propinas_pagadas_efectivo) || 0,
        pendientes: Array.isArray(s.pendientes) ? s.pendientes : [],
        cuentas_mesa: Array.isArray(s.cuentas_mesa) ? s.cuentas_mesa : [],
        cuentas_abiertas: s.cuentas_abiertas || null,
        por_cobrar: s.por_cobrar || s.pendiente || { num: 0, total: 0 },
        arqueo: s.arqueo || null,
        total_dia: Number(cerrado.ventas_totales), num_pedidos: cerrado.pedidos_count,
        correcciones: await listarCorreccionesCaja(req.negocioId, fecha),
      });
    }
    const vivo = await calcularCorteVivo(req.negocioId, fecha);
    // Quién cerraría el corte: se muestra en la confirmación de cierre.
    let usuarioActual = null;
    if (req.usuarioId) {
      const { rows } = await pool.query('SELECT nombre FROM usuarios WHERE id = $1', [req.usuarioId]).catch(() => ({ rows: [] }));
      usuarioActual = rows[0]?.nombre || null;
    }
    // El admin ve el esperado siempre; otro rol cuenta a ciegas.
    res.json(vistaCorteParaRol({
      cerrado: false, ...vivo, usuario_actual: usuarioActual,
      total_dia: vivo.ventas_totales, num_pedidos: vivo.pedidos_count,
      correcciones: await listarCorreccionesCaja(req.negocioId, fecha),
    }, req.rol));
  } catch (e) {
    console.error('[Corte] GET:', e.message);
    res.status(500).json({ error: 'No pudimos calcular el corte' });
  }
});

app.get('/api/corte-caja/historial', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    res.json(await listarCortes(req.negocioId, { limite: req.query.limite }));
  } catch (e) {
    console.error('[Corte] historial:', e.message);
    res.status(500).json({ error: 'No pudimos leer el historial de cortes' });
  }
});

app.post('/api/corte-caja/movimientos', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const mov = await registrarMovimiento(req.negocioId, {
      tipo: req.body?.tipo, monto: req.body?.monto, motivo: req.body?.motivo,
      usuarioId: req.usuarioId, fecha: req.body?.fecha || null });
    res.status(201).json(mov);
  } catch (e) {
    const codigos = { TIPO_INVALIDO: 400, MONTO_INVALIDO: 400, MOTIVO_REQUERIDO: 400, CORTE_CERRADO: 409 };
    if (codigos[e.code]) return res.status(codigos[e.code]).json({ error: e.message });
    console.error('[Corte] movimiento:', e.message);
    res.status(500).json({ error: 'No pudimos registrar el movimiento' });
  }
});

// Corregir o anular un movimiento capturado por error. Solo con el día
// abierto y con motivo; el antes y el después quedan en caja_correcciones.
function responderCorreccion(res, e, etiqueta) {
  const status = CODIGOS_HTTP_CORRECCION[e.code];
  if (status) return res.status(status).json({ error: e.message, code: e.code });
  console.error(`[Caja] ${etiqueta}:`, e.message);
  res.status(500).json({ error: 'No pudimos corregir el movimiento' });
}

app.patch('/api/corte-caja/movimientos/:id', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    res.json({ ok: true, ...(await corregirMovimiento(req.negocioId, req.params.id, {
      tipo: req.body?.tipo, monto: req.body?.monto, descripcion: req.body?.descripcion,
      motivo: req.body?.motivo, usuarioId: req.usuarioId || null })) });
  } catch (e) { responderCorreccion(res, e, 'corregir movimiento'); }
});

app.post('/api/corte-caja/movimientos/:id/anular', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    res.json({ ok: true, ...(await anularMovimiento(req.negocioId, req.params.id, {
      motivo: req.body?.motivo, usuarioId: req.usuarioId || null })) });
  } catch (e) { responderCorreccion(res, e, 'anular movimiento'); }
});

// Cerrar es IDEMPOTENTE: dos clicks devuelven el mismo corte con 200 y
// `ya_existia: true`, nunca dos cortes ni un error confuso.
app.post('/api/corte-caja/cerrar', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const { corte, yaExistia } = await cerrarCorte(req.negocioId, {
      fecha: req.body?.fecha || null,
      efectivoContado: req.body?.efectivo_contado,
      nota: req.body?.nota || null,
      usuarioId: req.usuarioId,
      // Cómo se contó (denominaciones o solo total); el servicio recalcula
      // la suma y rechaza un desacuerdo con efectivo_contado.
      arqueo: req.body?.arqueo || null,
      // Los dólares se cuentan aparte, en dólares (billetes enteros).
      dolaresContados: req.body?.dolares_contados ?? null,
      rol: req.rol || null,
    });
    // La impresión NUNCA gobierna el cierre: el corte ya está asentado en la
    // base antes de que se intente imprimir. Si la impresora está apagada, se
    // informa y queda el botón de reimprimir.
    const impresion = await imprimirCorte(req.negocioId, corte).catch(e => ({ error: e.message }));
    res.json({ ok: true, ya_existia: yaExistia, corte, impresion });
  } catch (e) {
    if (e.code === 'CONTADO_INVALIDO' || e.code === 'CONTEO_INVALIDO') return res.status(400).json({ error: e.message });
    if (e.code === 'CAJA_EN_MOVIMIENTO') return res.status(409).json({ error: e.message });
    console.error('[Corte] cerrar:', e.message);
    res.status(500).json({ error: 'No pudimos cerrar el corte' });
  }
});

app.get('/api/corte-caja/:fecha/ticket', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    if (!esFechaValida(req.params.fecha)) return res.status(400).json({ error: 'Fecha invalida' });
    const corte = await obtenerCorteCerrado(req.negocioId, req.params.fecha);
    if (!corte) return res.status(404).json({ error: 'Ese dia no tiene corte cerrado' });
    const negocioNombre = await obtenerNombreNegocio(req.negocioId).catch(() => 'XABOR');
    res.json({ folio: corte.folio, ticket: ticketCorte(corte, { negocioNombre: negocioNombre || 'XABOR' }) });
  } catch (e) {
    console.error('[Corte] ticket:', e.message);
    res.status(500).json({ error: 'No pudimos armar el ticket' });
  }
});

// Reimprimir NO crea otro corte ni recalcula nada: vuelve a mandar el mismo
// papel, armado desde el mismo snapshot.
app.post('/api/corte-caja/:fecha/imprimir', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    if (!esFechaValida(req.params.fecha)) return res.status(400).json({ error: 'Fecha invalida' });
    const corte = await obtenerCorteCerrado(req.negocioId, req.params.fecha);
    if (!corte) return res.status(404).json({ error: 'Ese dia no tiene corte cerrado' });
    res.json({ ok: true, impresion: await imprimirCorte(req.negocioId, corte, { reimpresion: true }) });
  } catch (e) {
    console.error('[Corte] imprimir:', e.message);
    res.status(500).json({ error: 'No pudimos enviar el corte a la impresora' });
  }
});

// ─── Ajustes de cierre semanal ──────────────────────────────────────────────
// Revisión de ventas NO facturadas de una semana operativa y registro de
// descuentos/bonificaciones/cortesías/devoluciones/ajustes. SOLO admin: un
// ajuste administrativo cambia cifras del reporte financiero. La venta
// original y los cortes cerrados jamás se tocan (ver ajustesCierre.js).
const CODIGOS_AJUSTES_400 = new Set([
  'FECHA_INVALIDA', 'FOLIOS_REQUERIDOS', 'FOLIOS_DUPLICADOS', 'FOLIO_INVALIDO',
  'TIPO_INVALIDO', 'MODO_INVALIDO', 'VALOR_INVALIDO', 'PORCENTUAL_INDIVIDUAL',
  'MOTIVO_REQUERIDO', 'OBJETIVO_REQUERIDO',
]);
function responderErrorAjuste(res, e, contexto) {
  if (CODIGOS_AJUSTES_400.has(e.code)) return res.status(400).json({ error: e.message, code: e.code });
  // Conflicto de carrera preview→commit: merece su propio estado para que la
  // UI lo distinga de un error de captura.
  if (e.code === 'FACTURADA_TRAS_PREVIEW' || e.code === 'SELECCION_NO_ELEGIBLE' ||
      e.code === 'FACTURACION_HISTORICA_NO_VERIFICADA') {
    return res.status(409).json({ error: e.message, code: e.code, rechazos: e.rechazos || [] });
  }
  console.error(`[Ajustes] ${contexto}:`, e.message);
  res.status(500).json({ error: 'Error en ajustes de cierre' });
}

app.get('/api/admin/ajustes-cierre/semana', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const [datos, ajustes] = await Promise.all([
      ventasDeSemana(req.negocioId, req.query.fecha || null),
      ajustesDeSemana(req.negocioId, req.query.fecha || null),
    ]);
    res.json({ ...datos, ajustes, tipos: TIPOS_AJUSTE, modos: MODOS_AJUSTE });
  } catch (e) { responderErrorAjuste(res, e, 'semana'); }
});

app.post('/api/admin/ajustes-cierre/preview', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const { fecha, folios, tipo, modo, valor, motivo } = req.body || {};
    res.json(await previewAjuste(req.negocioId, { fecha, folios, tipo, modo, valor, motivo }));
  } catch (e) { responderErrorAjuste(res, e, 'preview'); }
});

app.post('/api/admin/ajustes-cierre/aplicar', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const { fecha, folios, tipo, modo, valor, motivo } = req.body || {};
    const r = await aplicarAjuste(req.negocioId, { fecha, folios, tipo, modo, valor, motivo }, req.usuarioId || null);
    res.json({ ok: true, ...r });
  } catch (e) { responderErrorAjuste(res, e, 'aplicar'); }
});

app.post('/api/admin/ajustes-cierre/revertir', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const { ajusteId, loteId, motivo } = req.body || {};
    const r = await revertirAjuste(req.negocioId, { ajusteId, loteId, motivo, usuarioId: req.usuarioId || null });
    if (r.revertidos === 0) return res.status(404).json({ error: 'No hay ajustes aplicados con ese identificador' });
    res.json({ ok: true, ...r });
  } catch (e) { responderErrorAjuste(res, e, 'revertir'); }
});

app.get('/api/admin/ajustes-cierre/semana.csv', requireAdminSeguro, requireModulo('caja'), async (req, res) => {
  try {
    const { nombre, csv } = await csvSemana(req.negocioId, req.query.fecha || null);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename=${nombre}`);
    res.send('\ufeff' + csv);
  } catch (e) { responderErrorAjuste(res, e, 'csv'); }
});

// Un solo camino de impresión para cierre y reimpresión, y es el MISMO Xabor
// Edge que imprime comandas y cuentas: documento 'corte_caja' ruteado a la
// impresora que el negocio asignó a Caja. Sin sistema paralelo.
async function imprimirCorte(negocioId, corte, { reimpresion = false } = {}) {
  const negocioNombre = await obtenerNombreNegocio(negocioId).catch(() => 'XABOR');
  const texto = ticketCorte(corte, { negocioNombre: negocioNombre || 'XABOR' });
  const resumen = await crearTrabajosDeDocumento({
    negocioId, documento: 'corte_caja',
    origenTipo: 'corte_caja',
    // La reimpresión es una intención NUEVA (debe salir otro papel), así que
    // lleva su propio origenId; el cierre usa el id del corte para que un
    // doble click no dispare dos impresiones.
    origenId: reimpresion ? `${corte.id}:re:${Date.now()}` : corte.id,
    payload: { folio: corte.folio, fecha_operativa: corte.fecha_operativa, texto, reimpresion },
  });
  return {
    enviados: resumen.creados.length, duplicados: resumen.duplicados.length,
    sin_ruta: resumen.sinRuta.length > 0, avisos: resumen.avisos, error: resumen.error,
  };
}

// Control operativo por conversación. Admin y staff pueden usarlo; el
// recurso se valida contra el negocio de la sesión antes de leer o escribir.
async function validarConversacionPropia(req, res, next) {
  const pertenencia = await obtenerPertenenciaConversacion(req.params.telefono, req.negocioId);
  if (pertenencia === 'ajena') return res.status(403).json({ error: 'La conversación pertenece a otro negocio' });
  if (pertenencia === 'inexistente') return res.status(404).json({ error: 'Conversación no encontrada' });
  next();
}

async function cambiarAtencionConversacion(req, res, pausado) {
  const { telefono } = req.params;
  const negocioId = req.negocioId;
  // Actor obligatorio y con su rol REAL. El path legado (Bearer admin/staff
  // sin sesión de cookie) nunca setea req.usuarioId: sin un actor no se puede
  // auditar ni mutar. Se rechaza limpio (401) en vez de reventar (500) o
  // inventar un actor. El panel moderno usa cookie de sesión y sí lo trae.
  if (!req.usuarioId) {
    return res.status(401).json({ error: 'Sesión sin usuario: vuelve a iniciar sesión para tomar la conversación.' });
  }
  // Un superadmin operando un negocio AJENO por soporte se audita como
  // superadmin; un admin/staff del propio negocio, como actor del negocio.
  const actor = req.esSoporte ? { superadminId: req.usuarioId } : { actorUsuarioId: req.usuarioId };

  const client = await pool.connect();
  try {
    // ATÓMICO: estado + auditoría en una sola transacción. Si la auditoría
    // falla, el estado NO queda cambiado (antes: se pausaba y luego el 500 de
    // la auditoría dejaba estado parcial + error al cliente). El broadcast
    // solo sale DESPUÉS del commit.
    await client.query('BEGIN');
    const anterior = await getBotPausado(telefono, negocioId, client);
    if (!pausado) {
      const lock = await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok',[`wa:${negocioId}:${telefono}`]);
      if (!lock.rows[0].ok) { await client.query('ROLLBACK'); return res.status(409).json({error:'El asistente aún está terminando este turno. Intenta nuevamente en un momento.'}); }
      const {rows:[control]} = await client.query('SELECT requiere_revision FROM whatsapp_conversaciones WHERE negocio_id=$1 AND telefono=$2 FOR UPDATE',[negocioId,telefono]);
      if (control?.requiere_revision) {
        if(req.body?.revisionConfirmada !== true) { await client.query('ROLLBACK'); return res.status(409).json({error:'Revisa la conversación y los pedidos registrados antes de devolverla al bot.',requiereRevision:true}); }
        const {rows:[ultimo]}=await client.query('SELECT max(id)::text AS id FROM whatsapp_entradas WHERE negocio_id=$1 AND telefono=$2',[negocioId,telefono]);
        if(String(req.body.hastaEntrada || '') !== String(ultimo.id || '')) { await client.query('ROLLBACK'); return res.status(409).json({error:'Llegaron mensajes nuevos. Vuelve a abrir la conversación y revísalos antes de reactivar.',requiereRevision:true}); }
        // Acuse humano: no reejecuta ni cancela ventas. El próximo mensaje
        // inicia ciclo nuevo; los anteriores quedaron atendidos manualmente.
        // El estado legacy se borra. El del agente se REINICIA con una nueva
        // identidad de libro: borrarlo también haría que el próximo arranque
        // reutilizara `agente:<telefono>` y una confirmar_pedido histórica se
        // tomaría como repetida. Operaciones y mensajes siguen durables para
        // auditoría; carrito/evento/hechos empiezan limpios solo tras el acuse.
        await client.query(`UPDATE whatsapp_entradas SET estado='revisado',actualizado_at=now() WHERE negocio_id=$1 AND telefono=$2 AND estado IN ('revision','pendiente')`,[negocioId,telefono]);
        const { rows: [revisionAtencion] } = await client.query(
          `UPDATE whatsapp_conversaciones
              SET requiere_revision=false,motivo=NULL,revision=revision+1,actualizado_at=now()
            WHERE negocio_id=$1 AND telefono=$2
          RETURNING revision`, [negocioId, telefono],
        );
        if (revisionAtencion?.revision === undefined) throw new Error('CONVERSACION_REVISION_AUSENTE');
        await client.query('DELETE FROM conversacion_estado WHERE negocio_id=$1 AND session_id=$2',
          [negocioId, `meta-${negocioId}-${telefono}`]);
        const estadoReiniciado = estadoNuevoMesero({
          negocioId,
          conversacionId: `agente:${telefono}:r${revisionAtencion.revision}`,
        });
        await client.query(
          `INSERT INTO conversacion_estado (negocio_id,session_id,estado,revision)
           VALUES ($1,$2,$3::jsonb,1)
           ON CONFLICT (negocio_id,session_id) DO UPDATE
             SET estado=EXCLUDED.estado,
                 revision=conversacion_estado.revision+1,
                 actualizado_at=now()`,
          [negocioId, `agente:${telefono}`, JSON.stringify(estadoReiniciado)],
        );
      }
    }
    await upsertControlConversacion(telefono, pausado, negocioId, req.usuarioId, client);
    await registrarAuditoriaPlataforma({
      ...actor, accion: pausado ? 'tomar_conversacion' : 'devolver_conversacion_bot',
      negocioId, estadoAnterior: { telefono, bot_pausado: anterior },
      estadoNuevo: { telefono, bot_pausado: pausado },
    }, client);
    await client.query('COMMIT');
    broadcastNegocio(negocioId, { tipo: 'bot_pausado', telefono, pausado });
    res.json({ ok: true, pausado });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* ya cerrada */ }
    console.error('[Conversacion] cambiarAtencion:', e.message);
    res.status(500).json({ error: 'No se pudo cambiar la atención de esta conversación.' });
  } finally {
    client.release();
  }
}

app.post('/api/conversacion/:telefono/pausar', requireAdminSeguro, requireModulo('whatsapp'), validarConversacionPropia, async (req, res) => {
  await cambiarAtencionConversacion(req, res, true);
});

app.post('/api/conversacion/:telefono/reactivar', requireAdminSeguro, requireModulo('whatsapp'), validarConversacionPropia, async (req, res) => {
  await cambiarAtencionConversacion(req, res, false);
});

// «Marcar todas como revisadas» (Chats → Revisión): primero la vista previa y,
// al confirmar, la misma lista. Ver services/revisionEnLote.js.
app.get('/api/conversaciones/revision-en-lote', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await previsualizarRevisionEnLote(req.negocioId)); }
  catch (e) { console.error('[REVISION-LOTE] vista previa:', e.message); res.status(503).json({ error: 'No se pudieron consultar las conversaciones en revisión.' }); }
});

app.post('/api/conversaciones/revision-en-lote', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  // Mismo contrato que «Revisé y atendí»: sin un usuario no hay a quién auditar.
  if (!req.usuarioId) return res.status(401).json({ error: 'Sesión sin usuario: vuelve a iniciar sesión.' });
  const lista = listaRevisionEnLote(req.body?.conversaciones);
  if (!lista) return res.status(400).json({ error: 'Lista de conversaciones inválida: vuelve a abrir la vista previa.' });
  const actor = req.esSoporte ? { superadminId: req.usuarioId } : { actorUsuarioId: req.usuarioId };
  try {
    res.json(await aplicarRevisionEnLote(req.negocioId, lista, {
      usuarioId: req.usuarioId, actor,
      broadcast: (telefono) => broadcastNegocio(req.negocioId, { tipo: 'bot_pausado', telefono, pausado: false, requiereRevision: false, motivo: null }),
    }));
  } catch (e) { console.error('[REVISION-LOTE] aplicar:', e.message); res.status(500).json({ error: 'No se pudieron marcar las conversaciones.' }); }
});

// ─── Avisos del panel (la campanita, 24-nov-2026) ─────────────────────────
// Lo que antes iba (o debía ir) por WhatsApp al dueño se queda en el panel.
// Solo administrador y solo de su negocio; con la bandera avisos_panel_v1
// apagada responde { activo: false } sin leer ni escribir avisos. Ver
// services/avisosPanel.js y panel/avisos-panel.js.
app.get('/api/admin/avisos-panel', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await listarAvisosPanel(req.negocioId)); }
  catch (e) { console.error('[Avisos panel] lista:', e.message); res.status(503).json({ error: 'No se pudieron leer los avisos.' }); }
});

// Una sesión de soporte (superadmin) no es un usuario del negocio: marca el
// aviso como visto sin anotar quién.
const quienVeAviso = (req) => (req.esSoporte ? null : req.usuarioId || null);

app.post('/api/admin/avisos-panel/visto-todos', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  try { res.json(await marcarAvisosVistos(req.negocioId, { usuarioId: quienVeAviso(req) })); }
  catch (e) { console.error('[Avisos panel] marcar todos:', e.message); res.status(500).json({ error: 'No se pudieron marcar los avisos.' }); }
});

app.post('/api/admin/avisos-panel/:id/visto', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  if (!/^\d{1,18}$/.test(req.params.id)) return res.status(400).json({ error: 'Aviso inválido.' });
  try { res.json(await marcarAvisosVistos(req.negocioId, { id: req.params.id, usuarioId: quienVeAviso(req) })); }
  catch (e) { console.error('[Avisos panel] marcar:', e.message); res.status(500).json({ error: 'No se pudo marcar el aviso.' }); }
});

app.get('/api/conversacion/:telefono/estado-bot', requireAdminSeguro, requireModulo('whatsapp'), validarConversacionPropia, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(await obtenerEstadoAtencionConversacion(pool, req.negocioId, req.params.telefono));
  } catch (e) {
    console.error('[Conversacion] estado de atención no disponible:', e.message);
    res.status(503).json({ error: 'No se pudo comprobar el estado de atención. No se cambió ninguna pausa.' });
  }
});

// ─── Documentos PDF en el chat ────────────────────────────────────────────────
// Módulo por negocio (chat_documentos_pdf) + validación de pertenencia de la
// conversación (mismo criterio que /api/conversacion/*) -- el frontend nunca
// es la fuente de verdad: si el botón se manipula para llamar a estas rutas
// sin el módulo habilitado, requireModulo responde 403 igual.

app.post('/api/documentos/enviar', requireAdminSeguro, requireModulo('chat_documentos_pdf'),
  rateLimitMiddleware(req => `doc-enviar:${req.negocioId}`, 20, 60 * 1000),
  async (req, res) => {
    const { telefono, filename, base64, caption } = req.body || {};
    if (typeof telefono !== 'string' || !telefono.trim()) return res.status(400).json({ error: 'telefono requerido' });
    if (typeof base64 !== 'string' || !base64.trim()) return res.status(400).json({ error: 'base64 requerido' });

    const pertenencia = await obtenerPertenenciaConversacion(telefono, req.negocioId);
    if (pertenencia === 'ajena') return res.status(403).json({ error: 'La conversación pertenece a otro negocio' });

    let buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch {
      return res.status(400).json({ error: 'base64 inválido' });
    }

    const resultado = await procesarDocumentoSaliente({ negocioId: req.negocioId, buffer, filename });
    if (!resultado.ok) {
      const mensajes = { archivo_vacio: 'Archivo vacío', tamano_excedido: 'El archivo excede el tamaño máximo permitido', mime_invalido: 'El archivo no es un PDF válido' };
      return res.status(400).json({ error: mensajes[resultado.motivo] || 'Archivo inválido' });
    }

    const credenciales = await obtenerCredencialesWhatsappNegocio(req.negocioId);
    if (!credenciales?.accessToken) return res.status(409).json({ error: 'WhatsApp no configurado para este negocio' });

    try {
      const envio = await enviarDocumento(telefono, buffer, resultado.filename, caption || '', credenciales);
      const documento = await crearDocumentoSaliente({
        negocioId: req.negocioId, telefono, filename: resultado.filename, sizeBytes: resultado.sizeBytes,
        storageKey: resultado.storageKey, caption: caption || null, wamid: envio?.messages?.[0]?.id || null,
        createdBy: req.usuarioId,
      });
      const msg = await guardarMensaje(telefono, null, 'saliente', `📄 ${resultado.filename}`, req.negocioId, 'humano', documento.wamid, 'documento', documento.id);
      if (msg) broadcastNegocio(req.negocioId, { tipo: 'nuevo_mensaje', mensaje: msg, documento });
      res.json({ ok: true, documento });
    } catch (e) {
      console.error('[POST /api/documentos/enviar] Error:', e.message);
      res.status(502).json({ error: 'No se pudo enviar el documento a WhatsApp' });
    }
  }
);

app.get('/api/documentos/:id', requireAdminSeguro, requireModulo('chat_documentos_pdf'), async (req, res) => {
  const pertenencia = await obtenerPertenenciaDocumento(req.params.id, req.negocioId);
  if (pertenencia === 'ajena') return res.status(403).json({ error: 'El documento pertenece a otro negocio' });
  if (pertenencia === 'inexistente') return res.status(404).json({ error: 'Documento no encontrado' });
  const documento = await obtenerDocumento(req.params.id, req.negocioId);
  res.json(documento);
});

app.get('/api/documentos/:id/archivo', requireAdminSeguro, requireModulo('chat_documentos_pdf'), async (req, res) => {
  const documento = await obtenerDocumento(req.params.id, req.negocioId);
  if (!documento) return res.status(404).json({ error: 'Documento no encontrado' });
  if (documento.estado !== 'listo' || !documento.storage_key) return res.status(409).json({ error: 'El documento no está listo todavía' });

  if (driverEsLocal()) {
    const buffer = await leerArchivo(documento.storage_key);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${sanitizarNombreArchivo(documento.filename)}"`);
    return res.send(buffer);
  }
  const url = await obtenerUrlDescarga(documento.storage_key, { ttlSegundos: 300 });
  res.redirect(url);
});

// Borrar un documento: solo admin (operador nunca borra, por especificación).
app.delete('/api/documentos/:id', requireAdminSeguro, requireModulo('chat_documentos_pdf'), async (req, res) => {
  const documento = await obtenerDocumento(req.params.id, req.negocioId);
  if (!documento) return res.status(404).json({ error: 'Documento no encontrado' });
  if (documento.storage_key) await eliminarArchivo(documento.storage_key);
  await eliminarDocumentoRegistro(req.params.id);
  broadcastNegocio(req.negocioId, { tipo: 'documento_eliminado', documentoId: req.params.id });
  res.json({ ok: true });
});

// ─── Imágenes en el chat ───────────────────────────────────────────────────────
// Mismo patrón que documentos PDF (arriba), gateado por 'chat_imagenes' en
// vez de 'chat_documentos_pdf' -- son módulos independientes. Reutiliza la
// misma tabla `documentos` (categoria='imagen') y las mismas funciones de
// pertenencia (obtenerPertenenciaDocumento/obtenerDocumento no filtran por
// categoria a propósito: un documento es un documento, sea PDF o imagen,
// para efectos de aislamiento por negocio).
//
// Envía hasta MAX_IMAGENES_POR_ENVIO en un solo POST (un mensaje de WhatsApp
// por imagen -- Meta no soporta múltiples adjuntos en un solo mensaje) --
// se procesan en serie y se reporta cuáles tuvieron éxito/error, en vez de
// abortar todo el lote ante el primer fallo.
app.post('/api/imagenes/enviar', requireAdminSeguro, requireModulo('chat_imagenes'),
  rateLimitMiddleware(req => `img-enviar:${req.negocioId}`, 20, 60 * 1000),
  async (req, res) => {
    const { telefono, imagenes, caption } = req.body || {};
    if (typeof telefono !== 'string' || !telefono.trim()) return res.status(400).json({ error: 'telefono requerido' });
    if (!Array.isArray(imagenes) || imagenes.length === 0) return res.status(400).json({ error: 'Al menos una imagen requerida' });
    if (imagenes.length > MAX_IMAGENES_POR_ENVIO) return res.status(400).json({ error: `Máximo ${MAX_IMAGENES_POR_ENVIO} imágenes por envío` });

    const pertenencia = await obtenerPertenenciaConversacion(telefono, req.negocioId);
    if (pertenencia === 'ajena') return res.status(403).json({ error: 'La conversación pertenece a otro negocio' });

    const credenciales = await obtenerCredencialesWhatsappNegocio(req.negocioId);
    if (!credenciales?.accessToken) return res.status(409).json({ error: 'WhatsApp no configurado para este negocio' });

    const resultados = [];
    for (const item of imagenes) {
      const { filename, base64 } = item || {};
      if (typeof base64 !== 'string' || !base64.trim()) {
        resultados.push({ ok: false, filename: filename || null, error: 'base64 requerido' });
        continue;
      }
      let buffer;
      try {
        buffer = Buffer.from(base64, 'base64');
      } catch {
        resultados.push({ ok: false, filename: filename || null, error: 'base64 inválido' });
        continue;
      }

      const resultado = await procesarImagenSaliente({ negocioId: req.negocioId, telefono, buffer, filename });
      if (!resultado.ok) {
        const mensajes = { archivo_vacio: 'Archivo vacío', tamano_excedido: 'El archivo excede el tamaño máximo permitido', mime_invalido: 'El archivo no es una imagen jpg/png/webp válida', imagen_corrupta: 'La imagen está dañada o incompleta' };
        resultados.push({ ok: false, filename: filename || null, error: mensajes[resultado.motivo] || 'Archivo inválido' });
        continue;
      }

      try {
        const envio = await enviarImagenBuffer(telefono, resultado.buffer, resultado.filename, resultado.mimeType, caption || '', credenciales);
        const documento = await crearRegistroImagenSaliente({
          negocioId: req.negocioId, telefono, filename: resultado.filename, mimeType: resultado.mimeType,
          sizeBytes: resultado.sizeBytes, storageKey: resultado.storageKey, caption: caption || null,
          wamid: envio?.messages?.[0]?.id || null, createdBy: req.usuarioId, checksum: resultado.checksum,
        });
        const msg = await guardarMensaje(telefono, null, 'saliente', caption ? `📷 ${caption}` : '📷 Imagen', req.negocioId, 'humano', documento.wamid, 'imagen', documento.id);
        if (msg) broadcastNegocio(req.negocioId, { tipo: 'nuevo_mensaje', mensaje: msg, documento });
        resultados.push({ ok: true, documento });
      } catch (e) {
        console.error('[POST /api/imagenes/enviar] Error:', e.message);
        resultados.push({ ok: false, filename: resultado.filename, error: 'No se pudo enviar la imagen a WhatsApp' });
      }
    }

    const huboExito = resultados.some(r => r.ok);
    res.status(huboExito ? 200 : 502).json({ ok: huboExito, resultados });
  }
);

app.get('/api/imagenes/:id', requireAdminSeguro, requireModulo('chat_imagenes'), async (req, res) => {
  const pertenencia = await obtenerPertenenciaDocumento(req.params.id, req.negocioId);
  if (pertenencia === 'ajena') return res.status(403).json({ error: 'La imagen pertenece a otro negocio' });
  if (pertenencia === 'inexistente') return res.status(404).json({ error: 'Imagen no encontrada' });
  res.json(await obtenerDocumento(req.params.id, req.negocioId));
});

app.get('/api/imagenes/:id/archivo', requireAdminSeguro, requireModulo('chat_imagenes'), async (req, res) => {
  const documento = await obtenerDocumento(req.params.id, req.negocioId);
  if (!documento) return res.status(404).json({ error: 'Imagen no encontrada' });
  if (documento.estado !== 'listo' || !documento.storage_key) return res.status(409).json({ error: 'La imagen no está lista todavía' });

  if (driverEsLocal()) {
    const buffer = await leerArchivo(documento.storage_key);
    res.setHeader('Content-Type', documento.mime_type || 'image/jpeg');
    // A diferencia de los documentos PDF, el filename de una imagen
    // SALIENTE ya quedó saneado con su extensión real (jpg/png/webp) al
    // crearse; una imagen ENTRANTE se registra sin extensión (Meta no
    // manda filename para imágenes, a diferencia de documentos) -- se le
    // agrega aquí a partir del mime_type real si todavía no la tiene.
    // sanitizarNombreArchivo() (la de documentos.js) NO sirve porque
    // fuerza ".pdf".
    const extPorMime = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    let nombreDescarga = documento.filename.replace(/[\\/"]/g, '_');
    if (!/\.(jpe?g|png|webp)$/i.test(nombreDescarga)) {
      nombreDescarga += `.${extPorMime[documento.mime_type] || 'jpg'}`;
    }
    res.setHeader('Content-Disposition', `inline; filename="${nombreDescarga}"`);
    return res.send(buffer);
  }
  const url = await obtenerUrlDescarga(documento.storage_key, { ttlSegundos: 300 });
  res.redirect(url);
});

// ─── Cotizaciones ──────────────────────────────────────────────────────────────
// Límite temporal del piloto: generoso para el caso de uso real de
// eventos/catering/florería, pero evita una cotización con cientos de
// partidas (PDF grande, renderización lenta en Chromium).
const COTIZACION_ITEMS_MAXIMO = 50;
// Hotfix (desglose de IVA): validado en la frontera de la API -- fail
// closed con 400 claro en vez de dejar que una tasa inválida llegue al
// CHECK de la base (que respondería un 500 genérico).
function impuestosPctInvalido(valor) {
  return valor !== undefined && (typeof valor !== 'number' || !Number.isFinite(valor) || valor < 0 || valor > 100);
}

app.get('/api/cotizaciones', requireAdminSeguro, requireModulo('cotizaciones'), async (req, res) => {
  const cotizaciones = await listarCotizaciones(req.negocioId, { telefono: req.query.telefono || null });
  res.json(cotizaciones);
});

app.get('/api/cotizaciones/:id', requireAdminSeguro, requireModulo('cotizaciones'), async (req, res) => {
  const pertenencia = await obtenerPertenenciaCotizacion(req.params.id, req.negocioId);
  if (pertenencia === 'ajena') return res.status(403).json({ error: 'La cotización pertenece a otro negocio' });
  if (pertenencia === 'inexistente') return res.status(404).json({ error: 'Cotización no encontrada' });
  res.json(await obtenerCotizacion(req.params.id, req.negocioId));
});

app.post('/api/cotizaciones', requireAdminSeguro, requireModulo('cotizaciones'), requireModulo('generador_cotizaciones'), async (req, res) => {
  const { telefono, evento, vigenciaHasta, anticipoRequerido, notas, terminos, items, impuestosPct } = req.body || {};
  if (typeof telefono !== 'string' || !telefono.trim()) return res.status(400).json({ error: 'telefono requerido' });
  // Hotfix: NO se valida "pertenencia" del teléfono aquí a propósito.
  // obtenerPertenenciaConversacion() responde 'ajena' si ese teléfono ya
  // aparece en `clientes`/`mensajes` (tablas con PK global por telefono,
  // pre-Fase-0-CRM) bajo OTRO negocio -- correcto para no filtrar el
  // HISTORIAL de chat de otro negocio, pero equivocado aquí: un mismo
  // teléfono puede y debe poder ser cliente de varios negocios
  // simultáneamente. crearCotizacion() nunca lee ni escribe
  // clientes/perfiles_clientes -- la cotización queda aislada solo por
  // negocio_id (columna propia, con folio único por negocio), así que no
  // hay ninguna mezcla de datos posible al quitar este gate. Ver
  // fase-cotizaciones-multiempresa-telefono.mjs para la prueba explícita
  // del contrato (mismo teléfono, negocios distintos, cero fuga).
  if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Al menos un item requerido' });
  if (items.length > COTIZACION_ITEMS_MAXIMO) return res.status(400).json({ error: `Máximo ${COTIZACION_ITEMS_MAXIMO} partidas por cotización` });
  if (impuestosPctInvalido(impuestosPct)) return res.status(400).json({ error: 'impuestosPct debe ser un número entre 0 y 100' });
  try {
    const cotizacion = await crearCotizacion({
      negocioId: req.negocioId, telefono, createdBy: req.usuarioId, evento, vigenciaHasta,
      anticipoRequerido, notas, terminos, items, impuestosPct,
    });
    res.json(cotizacion);
  } catch (e) {
    console.error('[POST /api/cotizaciones] Error:', e.message);
    res.status(400).json({ error: 'No se pudo crear la cotización' });
  }
});

app.patch('/api/cotizaciones/:id', requireAdminSeguro, requireModulo('cotizaciones'), requireModulo('generador_cotizaciones'), async (req, res) => {
  const pertenencia = await obtenerPertenenciaCotizacion(req.params.id, req.negocioId);
  if (pertenencia === 'ajena') return res.status(403).json({ error: 'La cotización pertenece a otro negocio' });
  if (pertenencia === 'inexistente') return res.status(404).json({ error: 'Cotización no encontrada' });
  const { evento, vigenciaHasta, anticipoRequerido, notas, terminos, items, impuestosPct } = req.body || {};
  if (Array.isArray(items) && items.length > COTIZACION_ITEMS_MAXIMO) return res.status(400).json({ error: `Máximo ${COTIZACION_ITEMS_MAXIMO} partidas por cotización` });
  if (impuestosPctInvalido(impuestosPct)) return res.status(400).json({ error: 'impuestosPct debe ser un número entre 0 y 100' });
  try {
    const cotizacion = await actualizarCotizacion(req.params.id, req.negocioId, { evento, vigenciaHasta, anticipoRequerido, notas, terminos }, items || null, impuestosPct);
    res.json(cotizacion);
  } catch (e) {
    console.error('[PATCH /api/cotizaciones/:id] Error:', e.message);
    res.status(400).json({ error: 'No se pudo actualizar la cotización' });
  }
});

app.get('/api/cotizaciones/:id/pdf', requireAdminSeguro, requireModulo('cotizaciones'), async (req, res) => {
  const pertenencia = await obtenerPertenenciaCotizacion(req.params.id, req.negocioId);
  if (pertenencia === 'ajena') return res.status(403).json({ error: 'La cotización pertenece a otro negocio' });
  if (pertenencia === 'inexistente') return res.status(404).json({ error: 'Cotización no encontrada' });
  try {
    const resultado = await obtenerOGenerarPdfCotizacion(req.params.id, req.negocioId);
    if (driverEsLocal()) {
      const buffer = resultado.buffer || await leerArchivo(resultado.storageKey);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${resultado.cotizacion.folio}.pdf"`);
      return res.send(buffer);
    }
    const url = await obtenerUrlDescarga(resultado.storageKey, { ttlSegundos: 300 });
    res.redirect(url);
  } catch (e) {
    console.error('[GET /api/cotizaciones/:id/pdf] Error:', e.message);
    res.status(500).json({ error: 'No se pudo generar el PDF' });
  }
});

app.post('/api/cotizaciones/:id/enviar', requireAdminSeguro, requireModulo('cotizaciones'), requireModulo('chat_documentos_pdf'), async (req, res) => {
  const pertenencia = await obtenerPertenenciaCotizacion(req.params.id, req.negocioId);
  if (pertenencia === 'ajena') return res.status(403).json({ error: 'La cotización pertenece a otro negocio' });
  if (pertenencia === 'inexistente') return res.status(404).json({ error: 'Cotización no encontrada' });

  const credenciales = await obtenerCredencialesWhatsappNegocio(req.negocioId);
  if (!credenciales?.accessToken) return res.status(409).json({ error: 'WhatsApp no configurado para este negocio' });

  try {
    const { cotizacion, buffer, storageKey } = await obtenerOGenerarPdfCotizacion(req.params.id, req.negocioId);
    const bytesPdf = buffer || await leerArchivo(storageKey);
    const mensajeTexto = (req.body?.mensaje && String(req.body.mensaje).trim())
      || 'Hola, te compartimos la cotización solicitada. Quedamos atentos a cualquier ajuste.';
    const filename = `${cotizacion.folio}.pdf`;

    const envio = await enviarDocumento(cotizacion.telefono, bytesPdf, filename, mensajeTexto, credenciales);
    const documento = await crearDocumentoSaliente({
      negocioId: req.negocioId, telefono: cotizacion.telefono, filename, sizeBytes: bytesPdf.length,
      storageKey: storageKey, caption: mensajeTexto, wamid: envio?.messages?.[0]?.id || null, createdBy: req.usuarioId,
    });
    await pool.query('UPDATE documentos SET cotizacion_id = $2 WHERE id = $1', [documento.id, cotizacion.id]);
    const msg = await guardarMensaje(cotizacion.telefono, null, 'saliente', `📄 ${filename}`, req.negocioId, 'humano', documento.wamid, 'documento', documento.id);
    if (msg) broadcastNegocio(req.negocioId, { tipo: 'nuevo_mensaje', mensaje: msg, documento });

    const actualizada = await marcarCotizacionEnviada(req.params.id, req.usuarioId);

    // Fase 5 del Asistente Comercial: si esta cotización fue generada a
    // partir de una sesión conversacional de WhatsApp, la aprobación
    // humana explícita (esta misma request, ya autenticada) es el
    // momento correcto para finalizar esa sesión -- nunca antes. Nunca
    // bloquea la respuesta al admin si falla.
    obtenerSesionPorCotizacion(cotizacion.id, req.negocioId)
      .then(sesion => sesion && finalizarSesion(sesion.id, req.negocioId, 'aprobada'))
      .catch(e => console.error('[POST /api/cotizaciones/:id/enviar] Error finalizando sesión comercial:', e.message));

    res.json({ ok: true, cotizacion: actualizada, documento });
  } catch (e) {
    console.error('[POST /api/cotizaciones/:id/enviar] Error:', e.message);
    res.status(502).json({ error: 'No se pudo enviar la cotización' });
  }
});

// Ruta legada del simulador: no puede borrar carritos reales ni sesiones
// de otro negocio. WhatsApp se atiende desde los controles de conversación.
app.delete('/session/:sessionId', requireAdminSeguro, (req, res) => {
  if (!sessionIdPerteneceANegocio(req.params.sessionId,req.negocioId)) return res.status(403).json({error:'Sesión fuera del simulador de este negocio'});
  deleteSession(req.params.sessionId);
  res.json({ ok: true });
});

// Endpoint para el análisis semanal (llamado por scheduled task)
app.post('/internal/analizar-semana', async (req, res) => {
  const secret = req.headers['x-internal-secret'];
  // En producción no hay valor de respaldo: sin INTERNAL_SECRET la ruta
  // queda cerrada (guardaSecretos.js lo avisa al arrancar).
  const esperado = process.env.INTERNAL_SECRET || (esEntornoProductivo() ? '' : 'xabor-internal');
  if (!esperado || secret !== esperado) {
    return res.status(403).json({ error: 'No autorizado' });
  }
  res.json({ ok: true, mensaje: 'Análisis iniciado' });
  analizarSemana().catch(e => console.error('[Learner] Error en análisis:', e.message));
});

// Rappi — marcar productos sin stock
app.put('/api/rappi/stockout', requireAdmin, manejarStockout);

// Rappi — subir catálogo completo.
//
// RUTA CANÓNICA: /api/admin/rappi/subir-menu (más abajo), que resuelve el
// negocio de la sesión. Esta de aquí es la LEGACY (token global sin negocio):
// se conserva por compatibilidad con lo que ya existía, pero ya no puede
// publicar "el menú" a secas -- el catálogo es por negocio. Resuelve el
// negocio DUEÑO del store configurado (misma tabla que enruta los pedidos
// entrantes de Rappi) y falla cerrado si no lo encuentra: nunca publica un
// menú adivinado.
app.post('/api/rappi/subir-catalogo', requireAdmin, async (req, res) => {
  try {
    const { obtenerIntegracionCanal } = await import('./services/database.js');
    const storeId = process.env.RAPPI_STORE_ID || null;
    const duena = storeId ? await obtenerIntegracionCanal('rappi', storeId) : null;
    if (!duena?.negocioId) {
      return res.status(409).json({ error: 'No hay negocio vinculado al store de Rappi configurado' });
    }
    const catalogo = await construirCatalogoRappi(duena.negocioId);
    const resultado = await subirCatalogo(catalogo);
    console.log(`[Rappi] Catálogo subido — negocio=${duena.negocioId.slice(0, 8)}… store=…${String(storeId).slice(-4)} items=${catalogo.items.length}`);
    res.json({ ok: true, resultado });
  } catch (e) {
    console.error('[Rappi] Error subiendo catálogo:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Rappi — actualizar solo el schedule (sin re-subir todo el catálogo)
app.post('/api/rappi/actualizar-schedule', requireAdmin, async (req, res) => {
  try {
    const { obtenerIntegracionCanal } = await import('./services/database.js');
    const storeId = process.env.RAPPI_STORE_ID || null;
    const duena = storeId ? await obtenerIntegracionCanal('rappi', storeId) : null;
    if (!duena?.negocioId) {
      return res.status(409).json({ error: 'No hay negocio vinculado al store de Rappi configurado' });
    }
    const resultado = await actualizarSchedule(duena.negocioId);
    console.log('[Rappi] Schedule actualizado:', JSON.stringify(resultado));
    res.json({ ok: true, resultado });
  } catch (e) {
    console.error('[Rappi] Error actualizando schedule:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Rappi — activar/desactivar tienda manualmente
app.put('/api/rappi/estado-tienda', requireAdmin, async (req, res) => {
  const { activa } = req.body;
  if (activa === undefined) return res.status(400).json({ error: 'Se requiere { activa: true|false }' });
  try {
    const resultado = await actualizarEstadoTienda(activa);
    rappiAbierto = activa; // sincronizar estado interno
    console.log(`[Rappi] Tienda ${activa ? 'activada' : 'desactivada'} manualmente`);
    res.json({ ok: true, resultado });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Rappi — registrar webhooks en producción (ejecutar una vez al configurar)
// Flujo: GET estado actual → POST registro → GET verificación → guardar secret en DB
app.post('/api/rappi/setup-webhooks', requireAdmin, async (req, res) => {
  const baseUrl = process.env.PUBLIC_URL || req.body?.baseUrl || 'https://xabor-agent-production.up.railway.app';
  const webhookUrl = `${baseUrl}/webhook/rappi`;

  try {
    // 1. Estado antes del registro
    const antesNEW = await obtenerWebhook('NEW_ORDER').catch(() => null);
    console.log('[Setup Webhooks] NEW_ORDER antes:', antesNEW ? JSON.stringify(antesNEW).slice(0, 200) : 'no existe');

    // 2. Registrar todos los webhooks con el formato oficial de Rappi
    const results = await configurarWebhooks(baseUrl);

    // 3. Guardar secret en DB si Rappi lo devuelve (sin imprimirlo completo)
    const secret = results['NEW_ORDER']?.registro?.secret
                || results['NEW_ORDER']?.registro?.data?.[0]?.secret;
    if (secret) {
      await actualizarConfiguracion({ rappi_webhook_secret: secret }).catch(() => {});
      console.log(`[Setup Webhooks] Secret guardado en DB — últimos 4: ...${secret.slice(-4)}`);
    }

    // 4. Respuesta: incluye verificación post-registro, oculta el secret completo
    const resp = {
      ok: true,
      storeId: process.env.RAPPI_STORE_ID,
      webhookUrl,
      secretGuardado: !!secret,
      eventos: {}
    };
    for (const [ev, r] of Object.entries(results)) {
      resp.eventos[ev] = r.error
        ? { error: r.error }
        : {
            registrado: !r.error,
            verificacion: r.verificacion
              ? { event: r.verificacion.event, stores: r.verificacion.stores || r.verificacion.data, state: r.verificacion.state || r.verificacion.status }
              : null
          };
    }
    res.json(resp);
  } catch (e) {
    console.error('[Setup Webhooks] Error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Pedido de prueba (solo para desarrollo)
// Configuración del negocio
app.get('/api/vapid-public', (req, res) => {
  const key = getIntegracion('vapid_public_key') || VAPID_PUBLIC;
  res.json({ publicKey: key || null });
});

// ⚠ Solo admin: configuracion.* incluye credenciales SAT (cert/llave cifrada/IV)
// y rappi_webhook_secret sin filtrar -- nunca debe llegar a un staff (ver
// hallazgo de seguridad de esta tarea). El panel de operación normal (todos
// los roles) usa /api/config/operativa, abajo, que sí filtra por allowlist.
app.get('/api/config', resolverNegocioSeguro('admin'), async (req, res) => {
  if (req.esNegocioPorDefecto) return res.json(negocioConfig);
  const cfg = await obtenerConfiguracion(req.negocioId);
  res.json(cfg);
});

// ✅ Config operativa — accesible a cualquier sesión válida (admin y staff).
// Allowlist cerrada a propósito (nunca blacklist): solo las claves que el
// panel realmente necesita para membrete/encabezado y tickets impresos. Si
// mañana se agrega una clave sensible nueva a `configuracion`, esta lista NO
// la expone automáticamente -- hay que agregarla aquí a mano, a propósito.
// Fase 2 (panel comercial): datos de contacto/ubicación agregados a la
// allowlist -- son información pública del negocio (igual que
// telefono/direccion, ya expuestos), nunca secretos. reglas_atencion
// (horarios/pedidos/políticas/entrenamiento del bot) NO se agrega aquí a
// propósito: es un JSON estructurado, no un campo de membrete, y ya se
// lee completo (sin filtrar) vía GET /api/config, admin-only.
const CONFIG_CLAVES_OPERATIVAS = [
  'nombre', 'nombre_corto', 'direccion', 'ciudad', 'rfc', 'telefono', 'whatsapp', 'horario', 'bot_avisos',
  'descripcion', 'email', 'referencia', 'codigo_postal', 'ubicacion', 'logo_url',
  'ordenes_por_persona', // capacidad operativa pública; nunca credenciales
];
app.get('/api/config/operativa', resolverNegocioSeguro(), async (req, res) => {
  const cfgCompleta = req.esNegocioPorDefecto ? negocioConfig : await obtenerConfiguracion(req.negocioId);
  const cfgOperativa = {};
  for (const clave of CONFIG_CLAVES_OPERATIVAS) cfgOperativa[clave] = cfgCompleta[clave] ?? '';
  res.json(cfgOperativa);
});

// Catálogo de zonas horarias para el selector de Config. Se filtra por lo que
// ESTE runtime reconoce: `America/Ciudad_Juarez` solo existe desde tzdata
// 2022g, así que una imagen vieja no debe ofrecer una zona que luego no podrá
// resolver. `actual` es lo que hoy usa el negocio (el default si nunca se
// guardó), para que el panel no tenga que adivinarlo.
app.get('/api/config/zonas-horarias', resolverNegocioSeguro('admin'), async (req, res) => {
  const cfg = await obtenerConfiguracion(req.negocioId);
  const guardada = String(cfg?.timezone || '').trim();
  res.json({
    grupos: zonasDisponibles(),
    actual: esZonaValida(guardada) ? guardada : TZ_PROYECTO,
    pordefecto: TZ_PROYECTO,
    guardada: guardada || null,
  });
});

// reglas_atencion llega del panel como objeto JS (Fase 2/4) -- se valida
// con la MISMA función que usa prompts.js para decidir si confía en un
// JSON guardado (validarEstructuraReglas), así que nunca se guarda algo
// que el propio bot rechazaría en tiempo de ejecución. Se normaliza a
// string antes de persistir porque configuracion.valor es TEXT.
app.put('/api/config', resolverNegocioSeguro('admin'), async (req, res) => {
  const cambios = { ...req.body };
  if ('ordenes_por_persona' in cambios) {
    if (![true, false, 'true', 'false'].includes(cambios.ordenes_por_persona)) {
      return res.status(400).json({ error: 'ordenes_por_persona debe ser true o false' });
    }
    cambios.ordenes_por_persona = String(cambios.ordenes_por_persona);
  }
  if ('reglas_atencion' in cambios) {
    let reglas = cambios.reglas_atencion;
    if (typeof reglas === 'string') {
      try { reglas = JSON.parse(reglas); } catch { return res.status(400).json({ error: 'reglas_atencion no es JSON válido' }); }
    }
    if (!validarEstructuraReglas(reglas)) {
      return res.status(400).json({ error: 'reglas_atencion no tiene la estructura esperada (horarios de los 7 días, pedidos.costo_envio, pedidos.pedido_minimo_entrega como número, cierres_especiales/promociones/politicas como arreglos)' });
    }
    // Días cerrados (festivos): se revisan solo al guardar; ver cierresEspeciales.js.
    const cierres = validarCierresEspeciales(reglas.cierres_especiales);
    if (!cierres.ok) return res.status(400).json({ error: cierres.error });
    cambios.reglas_atencion = JSON.stringify(reglas);
  }
  // La zona horaria se valida contra ICU, no contra una lista nuestra: una
  // zona inventada no truena al guardarse sino mucho después, dentro de
  // `Intl`, con la tienda ya en la calle. Falla cerrado aquí.
  if ('timezone' in cambios) {
    const tz = String(cambios.timezone || '').trim();
    if (!esZonaValida(tz)) {
      return res.status(400).json({ error: `Zona horaria desconocida: "${tz}"` });
    }
    cambios.timezone = tz;
    console.log(`[Zona] negocio=${req.negocioId} zona=${tz} por usuario=${req.usuarioId || 'legado'}`);
  }
  // ID de Google Analytics 4 de la tienda: misma validación que Tienda →
  // Analítica (tiendaAnalytics.js). Sin esto, esta ruta genérica guardaría un
  // valor que la tienda después ignora sin avisar.
  if ('ga4_measurement_id' in cambios) {
    try { cambios.ga4_measurement_id = normalizarGa4Id(cambios.ga4_measurement_id) || ''; }
    catch (e) { return res.status(400).json({ error: e.message }); }
  }
  // Meta Pixel de la tienda: misma validación que Tienda → Analítica
  // (tiendaMetaPixel.js): 15 o 16 dígitos, como texto.
  if ('meta_pixel_id' in cambios) {
    try { cambios.meta_pixel_id = normalizarMetaPixelId(cambios.meta_pixel_id) || ''; }
    catch (e) { return res.status(400).json({ error: e.message }); }
  }
  const ok = await actualizarConfiguracion(cambios, req.negocioId);
  if (!ok) return res.status(500).json({ error: 'Error al guardar' });
  if (req.esNegocioPorDefecto) {
    negocioConfig = { ...negocioConfig, ...cambios };
    broadcastNegocio(req.negocioId, { tipo: 'config_actualizada', config: negocioConfig });
    return res.json({ ok: true, config: negocioConfig });
  }
  const cfgActualizada = await obtenerConfiguracion(req.negocioId);
  res.json({ ok: true, config: cfgActualizada });
});

// ─── Usuarios del panel (Fase 5) ─────────────────────────────────────────────
// Las tres rutas exigen admin y resuelven el negocio EXCLUSIVAMENTE desde la
// sesión (req.negocioId, puesto por resolverNegocioSeguro) -- nunca desde
// body/query/params. Ningún handler acepta negocio_id del cliente, así que
// no hay forma de que un admin opere sobre un negocio que no es el suyo.
//
// requireAdminModerno, no requireAdminSeguro: administrar usuarios exige
// además req.usuarioId (identidad real de sesión nueva). El modo legado
// ADMIN_PASSWORD no tiene ningún usuarioId asociado -- no representa a una
// persona concreta, solo un rol compartido -- así que "no desactivarse a sí
// mismo" no tendría ningún significado ahí, y dejarlo pasar abriría la
// puerta a que cualquiera con esa contraseña compartida administre
// identidades reales sin quedar ligado a una cuenta. El resto del sistema
// (pedidos, config, etc.) sigue aceptando el modo legado sin cambios.
function requireAdminModerno(req, res, next) {
  requireAdminSeguro(req, res, () => {
    if (!req.usuarioId) {
      return res.status(403).json({ error: 'Esta acción requiere iniciar sesión con el sistema de usuarios (no con la contraseña de administrador compartida)' });
    }
    next();
  });
}

// Lo mismo para cualquier usuario del panel (admin o staff; el mesero ya lo
// rechaza resolverNegocioSeguro): sesión real con persona, nunca el token
// compartido. Hoy solo la usan las lecturas de /temporada (la encargada ve e
// imprime); qué ve cada quien lo decide esa ruta, no esta puerta.
function requireSesionModerna(req, res, next) {
  requireAuthSeguro(req, res, () => {
    if (!req.usuarioId) {
      return res.status(403).json({ error: 'Esta acción requiere iniciar sesión con el sistema de usuarios (no con la contraseña compartida)' });
    }
    next();
  });
}

// ─── Control real de módulos por negocio ────────────────────────────────────
// Middleware reutilizable -- se coloca DESPUÉS de requireAuthSeguro/
// requireAdminSeguro/resolverNegocioSeguro en la ruta (esos ya dejaron
// req.negocioId listo; este solo decide si ESE negocio puede usar el
// módulo). El negocio SIEMPRE sale de req.negocioId -- nunca de query/body/
// header, nunca se acepta uno enviado por el cliente. Ocultar la pestaña en
// el frontend no es suficiente: sin este middleware, la ruta seguía
// respondiendo 200 con datos reales aunque el módulo estuviera apagado.
// Funciona igual para admin y para staff -- ninguno de los dos evade el
// bloqueo por rol, el módulo se exige de todos modos.
// Respuesta 403 con código estructurado -- el frontend no debe depender
// solo del texto (que es para mostrar al usuario, puede cambiar de
// redacción); `codigo` es el campo estable para tomar decisiones de UI.
function responderModuloBloqueado(res, codigo, error) {
  return res.status(403).json({ error, codigo });
}

function requireModulo(modulo) {
  return async (req, res, next) => {
    if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
      return responderModuloBloqueado(res, 'sesion_invalida', 'Sesión inválida — no se pudo determinar el negocio');
    }
    if (!(await negocioEstaActivo(req.negocioId))) {
      return responderModuloBloqueado(res, 'negocio_suspendido', 'Negocio suspendido o inactivo');
    }
    const estado = await obtenerEstadoModulo(req.negocioId, modulo);
    if (MODULO_ESTADOS_DISPONIBLES_API.includes(estado)) return next();
    if (estado === 'suspendido') {
      return responderModuloBloqueado(res, 'modulo_suspendido', 'Este módulo está temporalmente suspendido.');
    }
    // 'pendiente' (vocabulario heredado) y 'pendiente_configuracion'
    // (vocabulario canónico, usado por Rewards) son equivalentes aquí --
    // ambos significan "contratado pero técnicamente no configurado".
    if (estado === 'pendiente' || estado === 'pendiente_configuracion') {
      return responderModuloBloqueado(res, 'modulo_pendiente_configuracion', 'Este módulo está pendiente de configuración.');
    }
    // 'no_configurado' (heredado), 'no_contratado' (canónico) o sin fila --
    // no contratado, el default seguro.
    return responderModuloBloqueado(res, 'modulo_no_contratado', 'Este módulo no está incluido para este negocio.');
  };
}

function requireModuloEnAltasPublicas(modulo) {
  return async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        'SELECT 1 FROM public.solicitudes_registro_basico WHERE negocio_id=$1 AND used_at IS NOT NULL',
        [req.negocioId]);
      if (!rows.length) return next();
      return await requireModulo(modulo)(req, res, next);
    } catch (e) {
      // Compatibilidad con despliegues anteriores a la migración de altas.
      if (e.code === '42P01') {
        try {
          const { rows: [r] } = await pool.query("SELECT to_regclass('public.solicitudes_registro_basico') AS tabla");
          if (r?.tabla === null) return next();
        } catch {}
      }
      console.error('[modulos-basico] Error comprobando módulo:', e.code || 'desconocido');
      return res.status(503).json({ error: 'No pudimos comprobar los módulos de tu negocio' });
    }
  };
}

// Igual que requireModulo pero pasa si el negocio tiene CUALQUIERA de los
// módulos dados. Para funciones que dejaron de ser exclusivas de un módulo:
// p. ej. Promociones nació en la Tienda online, pero ahora aplica también a
// POS y WhatsApp, así que un negocio con `menu` o `pos` (sin tienda) también
// debe poder administrarla.
function requireModuloAlguno(modulos) {
  const lista = Array.isArray(modulos) ? modulos : [modulos];
  return async (req, res, next) => {
    if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
      return responderModuloBloqueado(res, 'sesion_invalida', 'Sesión inválida — no se pudo determinar el negocio');
    }
    if (!(await negocioEstaActivo(req.negocioId))) {
      return responderModuloBloqueado(res, 'negocio_suspendido', 'Negocio suspendido o inactivo');
    }
    for (const m of lista) {
      const estado = await obtenerEstadoModulo(req.negocioId, m);
      if (MODULO_ESTADOS_DISPONIBLES_API.includes(estado)) return next();
    }
    return responderModuloBloqueado(res, 'modulo_no_contratado', 'Esta función no está incluida para este negocio.');
  };
}

// ─── Tienda Online ────────────────────────────────────────────────────────
// Vive en su propio módulo porque tiene dos superficies muy distintas (una
// pública sin sesión y otra de backoffice) y porque este archivo ya es
// demasiado grande. Se monta aquí, después de requireModulo, porque las
// rutas de backoffice lo necesitan.
registrarRutasTienda(app, {
  requireAuthSeguro, requireModulo, requireModuloAlguno,
  // Cuando la tienda asienta un pago de Clip al consultar al proveedor (el
  // cliente volvió de pagar), el panel se entera igual que con el webhook o
  // el barrido: mismo aviso y mismo recibo automático.
  alConfirmarPagoClip: (negocioId, folio, origen) => {
    broadcastNegocio(negocioId, { tipo: 'pago_confirmado', pedidoId: folio, proveedor: 'clip' });
    autoemitirReciboSilencioso(negocioId, folio, origen).catch(() => {});
  },
});
// El catálogo de WhatsApp solo acepta la sesión firmada (ver su módulo).
registrarRutasCatalogoWhatsapp(app, { requireSesionNegocio, requireModulo });

// Tarjeta de Rewards con QR: página pública /tarjeta/:codigo y emisión desde
// el perfil de Rewards. Apagada por negocio hasta rewards_tarjeta_qr_v1.
registrarRutasTarjetaRewards(app, { requireAdminSeguro, requireModulo });

// ─── Xecador (Personal) ───────────────────────────────────────────────────
// Directorio de empleados. Todas sus rutas son de administrador con sesión
// real (requireAdminModerno), cierran el paso al Superadmin (también en
// sesión de soporte; ver personalRutas.js) y exigen el módulo 'personal'.
// El checador (/checador y /api/checador/*) se registra desde ahí; sus avisos
// al administrador también llegan por push al panel del negocio.
registrarRutasPersonal(app, {
  requireAdminModerno, requireModulo,
  notificar: (negocioId, titulo, cuerpo) => enviarPushANegocio(negocioId, titulo, cuerpo, { url: '/app#empleados' }, { tag: 'xecador-aviso' }),
});

// ─── Pedidos de temporada (Thanksgiving) ─────────────────────────────────
// Formulario público para agendar platillos por ventana de entrega, con cupo
// por ventana. Aparte del flujo de comandas: no crea pedidos_activos ni
// imprime. La lista la ve el administrador en /temporada (nunca en /app, que
// imprime comandas en cada pestaña abierta).
registrarRutasTemporada(app, {
  requireAdminModerno,
  requireSesionModerna,
  notificar: (negocioId, titulo, cuerpo) => enviarPushANegocio(negocioId, titulo, cuerpo, { url: '/temporada' }, { tag: 'temporada-pedido' }),
});

// ─── Descuento a quien escribió con el negocio cerrado: el botón ─────────
// Encender / apagar desde Tienda → Promociones (solo administradores). Los
// envíos los hace el job de abajo; estas rutas no mandan nada a nadie.
registrarRutasDescuentoTrasCierre(app, { requireAdminSeguro });

// ─── Campañas de WhatsApp con plantilla aprobada por Meta ────────────────
// Clientes → Campañas (solo administradores con el módulo de WhatsApp).
// Crear una campaña solo deja la cola; la manda el job de abajo.
registrarRutasCampanasWa(app, { requireAdminSeguro, requireModulo });

// ─── Clientes: teléfonos del negocio y marca de interno ─────────────────
// Solo administradores; el negocio sale de la sesión. Lo que no es cliente
// (el WhatsApp de la sucursal, el comodín de caja, un empleado) sale de la
// Lista, de los segmentos y de las campañas (services/clientesSaneamiento.js).
registrarRutasClientesSaneamiento(app, { requireAdminSeguro });

// ─── Clientes: aviso de promociones de la tienda ───────────────────────────
// Solo administradores; el negocio sale de la sesión. El texto que el cliente
// lee junto al botón de pedir; cada cambio es una versión nueva
// (services/avisoPromociones.js).
registrarRutasAvisoPromociones(app, { requireAdminSeguro });
// Fase 2.2: Menú → Rappi → «Opciones sin clasificar» (solo administrador).
registrarRutasLineasEstructuradas(app, { requireAdminSeguro });
// Fase 3: Reportes → Productos y el detalle de Ventas (solo administrador, con
// POS y la bandera reportes_productos_v1 del negocio).
registrarRutasReporteProductos(app, { requireAdminSeguro, requireModulo });
// Asistente del restaurante, Fase 1: sus avisos en la campanita (solo
// administrador con POS, la bandera asistente_restaurante_v1 y en la lista
// de destinatarios). Ver src/asistenteRestaurante/.
registrarRutasAsistenteRestaurante(app, { requireAdminSeguro, requireModulo });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.get('/api/admin/usuarios', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
  const usuarios = await obtenerUsuariosDeNegocio(req.negocioId);
  // Quién tiene clave para autorizar quitar platillos (nunca el hash).
  const conPin = new Set((await listarAutorizadores(req.negocioId).catch(() => []))
    .filter(a => a.con_pin).map(a => String(a.id)));
  // Permisos por persona (176): el perfil y los permisos que de verdad tiene
  // (perfil + casillas), no las columnas crudas.
  res.json(Array.isArray(usuarios)
    ? usuarios.map(({ permisos_agregados, permisos_quitados, ...u }) => ({
        ...u,
        pin_autorizacion: conPin.has(String(u.id ?? u.usuario_id)),
        perfil: u.rol === 'staff' ? perfilDe(u) : null,
        permisos: [...permisosEfectivos({ ...u, permisos_agregados, permisos_quitados })],
      }))
    : usuarios);
});

// Permisos por persona (176): catálogo para la pantalla de Usuarios.
app.get('/api/admin/permisos/catalogo', requireAdminModerno, requireModulo('usuarios'), (req, res) => {
  res.json(catalogoPermisos());
});

// Perfil y casillas de un operador (rol 'staff') de este negocio. Solo el
// administrador (decisión del dueño, 30-nov-2026): el encargado no reparte
// permisos. El administrador no se edita (tiene todo) y el mesero no entra al
// panel. Queda en la auditoría con el antes y el después.
app.put('/api/admin/usuarios/:usuarioId/permisos', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
  let cambio;
  try { cambio = normalizarCambioPermisos(req.body); }
  catch (e) { return res.status(400).json({ error: e.message, codigo: e.code || 'PERMISOS_INVALIDOS' }); }
  try {
    const r = await fijarPermisosMembresia(req.params.usuarioId, req.negocioId, cambio);
    if (!r) {
      return res.status(404).json({ error: 'Solo se ajustan los permisos de un operador activo de tu negocio', codigo: 'NO_ES_OPERADOR' });
    }
    const actor = req.esSoporte ? { superadminId: req.usuarioId } : { actorUsuarioId: req.usuarioId };
    await registrarAuditoriaPlataforma({
      ...actor, accion: 'usuario_permisos_cambiados', negocioId: req.negocioId, usuarioId: req.params.usuarioId,
      estadoAnterior: r.antes, estadoNuevo: r.despues,
    }).catch(e => console.error('[Usuarios] auditoría de permisos:', e.message));
    console.log(`[Usuarios] permisos_cambiados negocio=${req.negocioId} usuario=${req.usuarioId} para=${req.params.usuarioId} perfil=${cambio.perfil}`);
    res.json({ ok: true, perfil: cambio.perfil, permisos: [...permisosEfectivos({ rol: 'staff', ...r.despues })] });
  } catch (e) {
    console.error('[PUT /api/admin/usuarios/:id/permisos] Error:', e.message);
    res.status(500).json({ error: 'No se pudieron guardar los permisos' });
  }
});

// Clave (PIN) para autorizar que se quite o cambie un platillo que ya salió a
// cocina. Solo admin o staff activos del negocio; dos personas no comparten
// PIN. Se guarda cifrada (scrypt) y nunca se devuelve.
app.put('/api/admin/usuarios/:usuarioId/pin-autorizacion', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
  try {
    await fijarPinAutorizacion(req.negocioId, req.params.usuarioId, req.body?.pin);
    console.log(`[Usuarios] pin_autorizacion_fijado negocio=${req.negocioId} usuario=${req.usuarioId} para=${req.params.usuarioId}`);
    res.json({ ok: true });
  } catch (e) { manejarErrorRestaurante(res, e); }
});
app.delete('/api/admin/usuarios/:usuarioId/pin-autorizacion', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
  try {
    await quitarPinAutorizacion(req.negocioId, req.params.usuarioId);
    console.log(`[Usuarios] pin_autorizacion_quitado negocio=${req.negocioId} usuario=${req.usuarioId} para=${req.params.usuarioId}`);
    res.json({ ok: true });
  } catch (e) { manejarErrorRestaurante(res, e); }
});

// Fase 2 de usuarios (177): «¿Quién eres?» y entrar con PIN en un aparato
// dado de alta; alta y baja de aparatos; «Mesero o cajera» ↔ personal del
// panel; cambiar el PIN de entrada. Los intentos de PIN por persona cuentan en
// la MISMA llave que la estación de meseros (el PIN es el mismo).
registrarRutasAparatosPin(app, {
  requireAdminModerno, requireModulo, leerCookieSesion, setCookieSesion, revalidarSocketsNegocio,
  limites: { porPersona: PIN_MESERO_INTENTOS, porAparato: PIN_ESTACION_INTENTOS, ventanaMs: QUINCE_MIN_MS },
});

app.post('/api/admin/usuarios', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
  const { nombre, email, password, tipo, pin } = req.body;
  if (typeof nombre !== 'string' || !nombre.trim()) {
    return res.status(400).json({ error: 'El nombre es obligatorio' });
  }

  // Mesero: persona de piso. Nombre + PIN, sin correo, sin invitación. El
  // rol se fija aquí ('mesero'), nunca se lee del body -- esta ruta no puede
  // usarse para fabricar un admin. El PIN se guarda hasheado (scrypt) y no
  // vuelve a salir por ninguna API.
  if (tipo === 'mesero') {
    if (typeof pin !== 'string' || !/^[0-9]{4,6}$/.test(pin)) {
      return res.status(400).json({ error: 'El PIN debe tener entre 4 y 6 dígitos', codigo: 'PIN_INVALIDO' });
    }
    try {
      const mesero = await crearMeseroConPin({ negocioId: req.negocioId, nombre: nombre.trim(), pin });
      console.log(`[Usuarios] mesero_creado negocio=${req.negocioId} usuario=${req.usuarioId} mesero=${mesero.id}`);
      return res.status(201).json(mesero);
    } catch (e) {
      if (e.code === 'PIN_INVALIDO') return res.status(400).json({ error: e.message, codigo: e.code });
      console.error('[POST /api/admin/usuarios] Error creando mesero:', e.message);
      return res.status(500).json({ error: 'Error al crear el mesero' });
    }
  }

  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    return res.status(400).json({ error: 'Correo inválido' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
  }
  const emailNorm = email.trim().toLowerCase();
  try {
    // El rol SIEMPRE es 'staff' aquí -- nunca se lee del body, así que esta
    // ruta no puede usarse para crear un admin.
    const existente = await obtenerUsuarioPorEmail(emailNorm);
    if (existente) {
      // El correo ya existe como identidad global (migración 006). Nunca se
      // vincula en silencio: se distingue entre "ya tiene cuenta en TU
      // negocio" (mensaje específico, accionable) y "el correo pertenece a
      // otra parte" (mensaje genérico, sin confirmar ni negar a qué negocio
      // pertenece -- evita filtrar información entre negocios).
      const membresia = await obtenerMembresiaCualquierEstado(existente.id, req.negocioId);
      if (membresia) {
        return res.status(409).json({
          error: membresia.activo
            ? 'Ya existe un usuario activo con ese correo en tu negocio'
            : 'Ya existe un usuario con ese correo en tu negocio, pero está desactivado. Actívalo en vez de crear uno nuevo.'
        });
      }
      return res.status(409).json({ error: 'Ya existe una cuenta con este correo. No se puede crear automáticamente desde aquí.' });
    }
    const nuevo = await crearUsuarioConPassword({ negocioId: req.negocioId, nombre: nombre.trim(), email: emailNorm, password, rol: 'staff' });
    res.status(201).json({ id: nuevo.id, nombre: nuevo.nombre, email: nuevo.email, rol: 'staff', activo: true });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Ya existe una cuenta con este correo' });
    console.error('[POST /api/admin/usuarios] Error:', e.message);
    res.status(500).json({ error: 'Error al crear usuario' });
  }
});

app.patch('/api/admin/usuarios/:usuarioId/estado', requireAdminModerno, requireModulo('usuarios'), async (req, res) => {
  const { usuarioId } = req.params;
  const { activo } = req.body;
  if (typeof activo !== 'boolean') {
    return res.status(400).json({ error: 'Falta el campo "activo" (boolean)' });
  }
  if (usuarioId === req.usuarioId) {
    return res.status(400).json({ error: 'No puedes desactivar tu propia cuenta' });
  }
  const ok = await actualizarEstadoMembresia(usuarioId, req.negocioId, activo);
  if (!ok) return res.status(404).json({ error: 'Usuario no encontrado en tu negocio' });
  res.json({ ok: true });
});

// ─── Superadmin de plataforma (Fase 6) ───────────────────────────────────────
// Deliberadamente NO usa resolverNegocioSeguro/requireAdminSeguro: un
// superadmin no opera "dentro" de un negocio -- ve y toca varios a la vez.
// La única credencial que exige es una sesión moderna (cookie válida, con
// usuarioId) cuyo usuarioId esté marcado en administradores_plataforma. El
// negocioId que esa sesión traiga (si trae alguno) es irrelevante aquí --
// por eso el privilegio "no depende de ser admin de Nonna Maye": basta con
// tener CUALQUIER sesión moderna válida más el registro en la tabla
// separada. Distingue 401 (sin sesión reconocible) de 403 (sesión
// reconocida -- moderna sin privilegio, o legado -- pero no autorizada
// aquí), tal como exige el resto de la plataforma.
async function requireSuperadmin(req, res, next) {
  const token = leerCookieSesion(req);
  const payload = token ? verificarTokenSesion(token) : null;
  if (payload && payload.usuarioId) {
    // Una sesión de SOPORTE está acotada a operar el panel de UN negocio --
    // nunca vale como sesión de la consola Superadmin. Sin este rechazo,
    // una cookie de soporte (cuyo usuarioId ES un superadmin) podría
    // encadenar una segunda sesión de soporte hacia otro negocio o tocar
    // cualquier endpoint /api/superadmin/* mientras "está dentro" de un
    // negocio. Para volver a la consola: salir de soporte (que revoca y
    // limpia la cookie) e iniciar sesión normal.
    if (payload.sop === true) {
      return res.status(403).json({ error: 'Estás en una sesión de soporte — sal de soporte para usar la consola de Superadmin' });
    }
    if (payload.est === true || payload.apa) return res.status(403).json({ error: 'La sesión operativa no permite usar la consola de Superadmin' });
    const esSuper = await esSuperadmin(payload.usuarioId, { iat: payload.iat });
    if (!esSuper) return res.status(403).json({ error: 'Acceso exclusivo del propietario de la plataforma' });
    // Segundo factor (144): la contraseña sola ya no abre la consola. La
    // cookie xabor_sa2fa tiene que estar atada a ESTA sesión y a la versión
    // vigente del TOTP. `codigo` le dice a superadmin.html que pida el código.
    let con2fa;
    try {
      con2fa = await sesion2faVigente(req, { usuarioId: payload.usuarioId, tokenSesion: token });
    } catch (e) {
      console.error('[requireSuperadmin] Error leyendo el segundo factor:', e.message);
      return res.status(503).json({ error: 'No se pudo verificar el segundo factor' });
    }
    if (!con2fa) return res.status(403).json({ error: 'Falta el segundo factor', codigo: '2FA_REQUERIDO' });
    req.usuarioId = payload.usuarioId;
    // El resto de la petición corre con { usuarioId, ip } en contexto:
    // registrarAuditoriaPlataforma toma de ahí la IP de cada acción.
    return contextoSuperadmin.run({ usuarioId: payload.usuarioId, ip: req.ip || null }, next);
  }
  const auth = req.headers['authorization'];
  const bearerToken = (auth && auth.startsWith('Bearer ')) ? auth.slice(7) : null;
  if (bearerToken && getRole(bearerToken)) {
    return res.status(403).json({ error: 'Esta sección requiere sesión de superadmin, no el modo legado' });
  }
  return res.status(401).json({ error: 'No autenticado' });
}

registrarRutasSuperadmin2fa(app, { leerCookieSesion });

const MODULOS_VALIDOS_API = [
  'pos', 'usuarios', 'caja', 'menu', 'impresion', 'whatsapp', 'voz', 'rappi', 'facturacion', 'rewards',
  'chat_imagenes', 'chat_documentos_pdf', 'cotizaciones', 'generador_cotizaciones', 'pagos', 'repartidores',
  'asistente_comercial_cotizaciones', 'restaurante', 'tienda_online', 'personal',
];
// Etiquetas legibles para los mensajes de error de dependencias. Salen de
// listarModulosDisponibles() -- la misma fuente única que usa la UI, para que
// un módulo nuevo no aparezca aquí como clave cruda.
const NOMBRES_MODULOS_SUPERADMIN = Object.fromEntries(
  listarModulosDisponibles().map(m => [m.clave, m.nombre]));
const MODULO_ESTADOS_DISPONIBLES_API = ['activo', 'configurado'];
const PLANES_VALIDOS_API = ['prueba', 'basico', 'pro', 'personalizado'];
const ESTADOS_NEGOCIO_VALIDOS_API = ['pendiente', 'activo', 'suspendido'];
const ESTADOS_INTEGRACION_VALIDOS_API = ['no_configurado', 'pendiente_configuracion', 'activo', 'suspendido', 'error'];

async function negocioExisteSuperadmin(negocioId) {
  if (typeof negocioId !== 'string' || !negocioId.trim()) return false;
  const { rows } = await pool.query('SELECT 1 FROM negocios WHERE id = $1', [negocioId.trim()]);
  return !!rows[0];
}

app.get('/api/superadmin/dashboard', requireSuperadmin, async (req, res) => {
  res.json(await obtenerDashboardSuperadmin());
});

app.get('/api/superadmin/negocios', requireSuperadmin, async (req, res) => {
  const { buscar = '', estado = '', plan = '', limit, offset } = req.query;
  const negocios = await obtenerNegociosParaSuperadmin({ buscar: String(buscar), estado: String(estado), plan: String(plan), limit, offset });
  res.json(negocios);
});

app.post('/api/superadmin/negocios', requireSuperadmin, async (req, res) => {
  const { nombre, slug, nombrePropietario, emailAdmin, telefono, nombreSucursal, ciudad, plan, modulosIniciales, estadoInicial } = req.body;

  if (typeof nombre !== 'string' || !nombre.trim()) return res.status(400).json({ error: 'El nombre comercial es obligatorio' });
  if (typeof nombrePropietario !== 'string' || !nombrePropietario.trim()) return res.status(400).json({ error: 'El nombre del propietario es obligatorio' });
  if (typeof emailAdmin !== 'string' || !EMAIL_RE.test(emailAdmin.trim())) return res.status(400).json({ error: 'Correo del administrador inválido' });
  if (typeof nombreSucursal !== 'string' || !nombreSucursal.trim()) return res.status(400).json({ error: 'El nombre de la sucursal principal es obligatorio' });
  if (!PLANES_VALIDOS_API.includes(plan)) return res.status(400).json({ error: 'Plan inválido' });
  if (!['pendiente', 'activo'].includes(estadoInicial)) return res.status(400).json({ error: 'Estado inicial inválido (solo pendiente o activo)' });
  if (modulosIniciales !== undefined && (!Array.isArray(modulosIniciales) || modulosIniciales.some(m => !MODULOS_VALIDOS_API.includes(m)))) {
    return res.status(400).json({ error: 'Módulos iniciales inválidos' });
  }
  // La UI previene, el backend GARANTIZA. Un alta por API (o una pantalla
  // desactualizada) no puede crear un negocio con Restaurante sin Menú:
  // el hueco no se vería hoy, se vería en operación dentro de una semana.
  const combinacion = validarCombinacion(modulosIniciales || [], { nombresUI: NOMBRES_MODULOS_SUPERADMIN });
  if (!combinacion.ok) {
    return res.status(400).json({ error: combinacion.error, faltantes: combinacion.faltantes });
  }

  try {
    const resultado = await crearNegocioCompleto({
      nombre: nombre.trim(), slugDeseado: slug, nombrePropietario: nombrePropietario.trim(),
      emailAdmin: emailAdmin.trim(), telefono: telefono || '', nombreSucursal: nombreSucursal.trim(),
      ciudad: ciudad || '', plan, modulosIniciales: modulosIniciales || [], estadoInicial,
      superadminId: req.usuarioId,
    });

    const baseUrl = process.env.PUBLIC_URL || 'https://xabor.mx';
    const enlace = `${baseUrl}/crear-password?token=${resultado.invitacion.token}`;
    let entregadoPorCorreo = false;
    try {
      const r = await enviarCorreoInvitacion({ to: resultado.usuario.email, nombre: resultado.usuario.nombre, negocioNombre: resultado.negocio.nombre, enlace });
      entregadoPorCorreo = r.enviado;
    } catch (errCorreo) {
      console.error('[POST /api/superadmin/negocios] Error al enviar invitación (negocio ya quedó creado):', errCorreo.message);
    }

    // Decisión aceptada (sin proveedor de correo configurado): el enlace se
    // muestra UNA SOLA VEZ en esta respuesta para que el superadmin lo copie
    // y lo envíe manualmente. Nunca se loguea, nunca queda recuperable
    // después (no hay ningún GET que vuelva a exponerlo) -- solo existe en
    // este JSON, una vez, para quien acaba de crear el negocio. Si en el
    // futuro se conecta un proveedor real, entregadoPorCorreo=true y el
    // enlace deja de incluirse automáticamente (ya no hace falta copiarlo).
    const { invitacion, ...resultadoSeguro } = resultado;
    res.status(201).json({
      ...resultadoSeguro,
      invitacionEnviadaPorCorreo: entregadoPorCorreo,
      enlaceInvitacion: entregadoPorCorreo ? undefined : enlace,
    });
  } catch (e) {
    if (e.code === 'SLUG_DUPLICADO' || e.code === '23505') return res.status(409).json({ error: 'El slug ya está en uso' });
    if (e.code === 'EMAIL_EXISTENTE') return res.status(409).json({ error: e.message });
    if (e.code === 'SLUG_INVALIDO') return res.status(400).json({ error: e.message });
    console.error('[POST /api/superadmin/negocios] Error:', e.message);
    res.status(500).json({ error: 'Error al crear el negocio' });
  }
});

app.post('/api/superadmin/negocios/:negocioId/reenviar-invitacion', requireSuperadmin, rateLimitMiddleware(req => `reenviar:${req.usuarioId}`, 10, 60 * 1000), async (req, res) => {
  try {
    const resultado = await reenviarInvitacion(req.params.negocioId, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });

    const baseUrl = process.env.PUBLIC_URL || 'https://xabor.mx';
    const enlace = `${baseUrl}/crear-password?token=${resultado.token}`;
    let entregado = false;
    try {
      const r = await enviarCorreoInvitacion({ to: resultado.usuario.email, nombre: resultado.usuario.nombre, negocioNombre: resultado.negocioNombre, enlace });
      entregado = r.enviado;
    } catch (errCorreo) {
      console.error('[POST /api/superadmin/negocios/:id/reenviar-invitacion] Error al enviar:', errCorreo.message);
    }

    // Mismo criterio que en la creación de negocio: sin proveedor de correo,
    // el enlace se devuelve UNA VEZ para que el superadmin lo copie a mano.
    // Nunca se loguea, y esta es la única respuesta que lo expone -- no hay
    // ningún GET que lo recupere después.
    res.json({
      ok: true, negocioNombre: resultado.negocioNombre, expiresAt: resultado.expiresAt,
      correoEntregado: entregado,
      enlaceInvitacion: entregado ? undefined : enlace,
    });
  } catch (e) {
    if (e.code === 'SIN_ADMIN' || e.code === 'INVITACION_ACEPTADA') return res.status(409).json({ error: e.message, codigo: e.code });
    console.error('[POST /api/superadmin/negocios/:id/reenviar-invitacion] Error:', e.message);
    res.status(500).json({ error: 'Error al reenviar la invitación' });
  }
});

app.get('/api/superadmin/negocios/:negocioId', requireSuperadmin, async (req, res) => {
  const detalle = await obtenerNegocioDetalleSuperadmin(req.params.negocioId);
  if (!detalle) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json(detalle);
});

// ─── Edición de negocios (Superadmin) ───────────────────────────────────────
// PATCH parcial: solo los campos enviados se tocan; validaciones con códigos
// explícitos → 400/409; todo cambio queda en auditoría de plataforma.
const CODIGOS_EDICION_400 = ['NOMBRE_INVALIDO', 'SLUG_INVALIDO', 'SLUG_RESERVADO', 'EMAIL_INVALIDO'];
const CODIGOS_EDICION_409 = ['SLUG_DUPLICADO', 'EMAIL_EN_USO', 'SIN_ADMIN', 'INVITACION_ACEPTADA'];
function responderErrorEdicion(res, e, fallback) {
  if (CODIGOS_EDICION_400.includes(e.code)) return res.status(400).json({ error: e.message, codigo: e.code });
  if (CODIGOS_EDICION_409.includes(e.code)) return res.status(409).json({ error: e.message, codigo: e.code });
  console.error(fallback, e.message);
  return res.status(500).json({ error: 'Error interno' });
}

app.patch('/api/superadmin/negocios/:negocioId', requireSuperadmin, async (req, res) => {
  try {
    const { nombre, slug, contacto } = req.body || {};
    if (nombre === undefined && slug === undefined && (contacto === undefined || typeof contacto !== 'object')) {
      return res.status(400).json({ error: 'Nada que editar: envía nombre, slug y/o contacto' });
    }
    const resultado = await actualizarDatosNegocioSuperadmin(req.params.negocioId, { nombre, slug, contacto }, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json({ ok: true, ...resultado });
  } catch (e) {
    responderErrorEdicion(res, e, '[PATCH /api/superadmin/negocios/:id] Error:');
  }
});

app.patch('/api/superadmin/negocios/:negocioId/admin', requireSuperadmin, async (req, res) => {
  try {
    const { email, nombre } = req.body || {};
    if (email === undefined && nombre === undefined) {
      return res.status(400).json({ error: 'Nada que editar: envía email y/o nombre' });
    }
    const resultado = await actualizarAdminNegocioSuperadmin(req.params.negocioId, { email, nombre }, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json({ ok: true, ...resultado });
  } catch (e) {
    responderErrorEdicion(res, e, '[PATCH /api/superadmin/negocios/:id/admin] Error:');
  }
});

app.get('/api/superadmin/negocios/:negocioId/invitaciones', requireSuperadmin, async (req, res) => {
  const detalle = await obtenerNegocioDetalleSuperadmin(req.params.negocioId);
  if (!detalle) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json({ invitaciones: await obtenerInvitacionesNegocio(req.params.negocioId) });
});

// "Generar nueva invitación": mismo núcleo transaccional que reenviar (la
// creación interna ya revoca las pendientes del usuario), pensada para
// usarse DESPUÉS de corregir el correo del admin. Guard compartido: si la
// invitación ya fue aceptada, 409 — jamás dos admins ni contraseñas pisadas.
app.post('/api/superadmin/negocios/:negocioId/invitaciones/nueva', requireSuperadmin,
  rateLimitMiddleware(req => `inv-nueva:${req.usuarioId}`, 10, 60 * 1000), async (req, res) => {
  try {
    const resultado = await reenviarInvitacion(req.params.negocioId, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    const baseUrl = process.env.PUBLIC_URL || 'https://xabor.mx';
    const enlace = `${baseUrl}/crear-password?token=${resultado.token}`;
    let entregado = false;
    try {
      const r = await enviarCorreoInvitacion({ to: resultado.usuario.email, nombre: resultado.usuario.nombre, negocioNombre: resultado.negocioNombre, enlace });
      entregado = r.enviado;
    } catch (errCorreo) {
      console.error('[POST /api/superadmin/negocios/:id/invitaciones/nueva] Error al enviar:', errCorreo.message);
    }
    res.json({
      ok: true, negocioNombre: resultado.negocioNombre, correoDestino: resultado.usuario.email,
      expiresAt: resultado.expiresAt, correoEntregado: entregado,
      enlaceInvitacion: entregado ? undefined : enlace,
    });
  } catch (e) {
    responderErrorEdicion(res, e, '[POST /api/superadmin/negocios/:id/invitaciones/nueva] Error:');
  }
});

app.patch('/api/superadmin/negocios/:negocioId/estado', requireSuperadmin, async (req, res) => {
  const { estado } = req.body;
  if (!ESTADOS_NEGOCIO_VALIDOS_API.includes(estado)) return res.status(400).json({ error: 'Estado inválido' });
  try {
    const resultado = await actualizarEstadoNegocioSuperadmin(req.params.negocioId, estado, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json(resultado);
  } catch (e) {
    console.error('[PATCH /api/superadmin/negocios/:id/estado] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el estado' });
  }
});

app.patch('/api/superadmin/negocios/:negocioId/plan', requireSuperadmin, async (req, res) => {
  const { plan } = req.body;
  if (!PLANES_VALIDOS_API.includes(plan)) return res.status(400).json({ error: 'Plan inválido' });
  try {
    const resultado = await actualizarPlanNegocioSuperadmin(req.params.negocioId, plan, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json(resultado);
  } catch (e) {
    console.error('[PATCH /api/superadmin/negocios/:id/plan] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el plan' });
  }
});

// Plan comercial (Fase 7) -- exclusivo de Superadmin, seguimiento
// interno de mensualidad/fechas/estado del contrato. Nunca se expone en
// ninguna ruta de autoservicio del propio negocio.
// ─── Asistente IA (Vision + giro) por negocio ──────────────────────────────
// Administra las claves EXISTENTES de configuracion (vision_imagenes /
// giro) sin SQL manual y sin deploy: el motor las lee por turno. El
// catalogo de giros es sugerencia de UI, no un ENUM -- un slug limpio
// nuevo es valido y el motor cae a core universal si no lo reconoce.
const GIROS_SUGERIDOS = [
  { clave: 'restaurante', nombre: 'Restaurante' },
  { clave: 'floreria_eventos', nombre: 'Florería y eventos' },
  { clave: 'pasteleria', nombre: 'Pastelería / repostería' },
  { clave: 'boutique', nombre: 'Boutique / ropa' },
  { clave: 'ferreteria', nombre: 'Ferretería / refacciones' },
  { clave: 'retail', nombre: 'Retail / productos' },
  { clave: 'servicios', nombre: 'Servicios' },
];

app.get('/api/superadmin/negocios/:negocioId/asistente-ia', requireSuperadmin, async (req, res) => {
  try {
    const estado = await obtenerAsistenteIaNegocio(req.params.negocioId);
    if (!estado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json({ ...estado, girosSugeridos: GIROS_SUGERIDOS });
  } catch (e) {
    console.error('[GET /api/superadmin/.../asistente-ia] Error:', e.message);
    res.status(500).json({ error: 'Error al consultar el asistente IA' });
  }
});

app.patch('/api/superadmin/negocios/:negocioId/asistente-ia', requireSuperadmin, async (req, res) => {
  // SOLO estos dos campos se leen del body: cualquier otra clave se
  // ignora -- este endpoint jamas escribe configuraciones arbitrarias.
  const { vision, giro } = req.body || {};
  try {
    const r = await actualizarAsistenteIaNegocio(req.params.negocioId, { vision, giro }, req.usuarioId);
    if (!r) return res.status(404).json({ error: 'Negocio no encontrado' });
    const estado = await obtenerAsistenteIaNegocio(req.params.negocioId);
    // Misma forma que el GET: la UI repinta el selector de giro con este
    // objeto, y sin el catálogo caería a "Otro..." para giros conocidos.
    res.json({ ok: true, ...estado, girosSugeridos: GIROS_SUGERIDOS });
  } catch (e) {
    if (e.code === 'VISION_INVALIDO' || e.code === 'GIRO_INVALIDO' || e.code === 'SIN_CAMBIOS') {
      return res.status(400).json({ error: e.message });
    }
    console.error('[PATCH /api/superadmin/.../asistente-ia] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el asistente IA' });
  }
});

app.get('/api/superadmin/negocios/:negocioId/plan-comercial', requireSuperadmin, async (req, res) => {
  const plan = await obtenerPlanComercial(req.params.negocioId);
  if (!plan) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json(plan);
});

app.patch('/api/superadmin/negocios/:negocioId/plan-comercial', requireSuperadmin, async (req, res) => {
  try {
    const resultado = await actualizarPlanComercial(req.params.negocioId, req.body || {}, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json(resultado);
  } catch (e) {
    if (e.code === 'ESTADO_INVALIDO') return res.status(400).json({ error: e.message });
    console.error('[PATCH /api/superadmin/negocios/:id/plan-comercial] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el plan comercial' });
  }
});

app.patch('/api/superadmin/negocios/:negocioId/modulos', requireSuperadmin, async (req, res) => {
  const { modulos } = req.body;
  if (!modulos || typeof modulos !== 'object' || Array.isArray(modulos)) return res.status(400).json({ error: 'Formato de módulos inválido' });
  // Misma garantía al EDITAR: quitarle el Menú a un negocio con Restaurante
  // lo deja sin poder capturar items en una mesa. Se valida el resultado
  // final (lo que quedaría activo), no solo el parche.
  try {
    const actualesRes = await pool.query(
      `SELECT modulo, estado FROM negocio_modulos WHERE negocio_id = $1`, [req.params.negocioId]);
    const finales = new Set(actualesRes.rows
      .filter(r => MODULO_ESTADOS_DISPONIBLES_API.includes(r.estado)).map(r => r.modulo));
    for (const [modulo, estado] of Object.entries(modulos)) {
      if (MODULO_ESTADOS_DISPONIBLES_API.includes(estado)) finales.add(modulo);
      else finales.delete(modulo);
    }
    const combinacionFinal = validarCombinacion([...finales], { nombresUI: NOMBRES_MODULOS_SUPERADMIN });
    if (!combinacionFinal.ok) {
      return res.status(400).json({ error: combinacionFinal.error, faltantes: combinacionFinal.faltantes });
    }
  } catch (e) {
    console.error('[PATCH modulos] validación de dependencias:', e.message);
  }
  try {
    const resultado = await actualizarModulosNegocioSuperadmin(req.params.negocioId, modulos, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json(resultado);
  } catch (e) {
    if (e.code === 'MODULO_INVALIDO' || e.code === 'ESTADO_MODULO_INVALIDO') return res.status(400).json({ error: e.message });
    // Desactivación segura de Restaurante: mesas abiertas bloquean el apagado
    // del módulo. No se cierra ni se borra nada; el operador decide.
    if (e.code === 'RESTAURANTE_CON_CUENTAS_ABIERTAS') {
      return res.status(409).json({ error: e.message, codigo: e.code, cuentasAbiertas: e.cuentasAbiertas });
    }
    console.error('[PATCH /api/superadmin/negocios/:id/modulos] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar los módulos' });
  }
});

// Fuente única de módulos para la UI (fix readiness restaurante): la lista
// y las etiquetas salen del backend (MODULOS_VALIDOS) -- el frontend deja
// de duplicarlas hardcodeadas, que es exactamente el desfase que dejó a
// 'restaurante' invisible en el panel.
app.get('/api/superadmin/modulos-disponibles', requireSuperadmin, (req, res) => {
  // La pantalla NO duplica ni la lista ni las dependencias: las recibe de
  // aquí, del mismo módulo con el que el backend valida. Si divergieran,
  // la UI dejaría pasar combinaciones que el backend rechaza.
  const modulos = listarModulosDisponibles().map(m => ({
    ...m,
    requiere: DEPENDENCIAS_MODULOS[m.clave] || [],
    explicacion: describirDependencias(m.clave, NOMBRES_MODULOS_SUPERADMIN),
  }));
  res.json({ modulos, grupos: GRUPOS_MODULOS, presets: PRESETS_MODULOS, dependencias: DEPENDENCIAS_MODULOS });
});

// ─── Readiness del módulo Restaurante (Superadmin, solo lectura) ────────────
// Criterio mínimo para operar: módulo activo + >=1 usuario activo +
// >=1 producto disponible + número de mesas válido (default 12 si no se
// configuró -- el default nunca bloquea la activación).
app.get('/api/superadmin/negocios/:negocioId/restaurante-readiness', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  const { rows: existe } = await pool.query('SELECT 1 FROM negocios WHERE id = $1', [negocioId]);
  if (!existe.length) return res.status(404).json({ error: 'Negocio no encontrado' });
  try {
    const [modulo, cfg, usuarios, productos] = await Promise.all([
      pool.query(`SELECT estado FROM negocio_modulos WHERE negocio_id = $1 AND modulo = 'restaurante'`, [negocioId]),
      pool.query(`SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = 'restaurante_num_mesas'`, [negocioId]),
      pool.query(`SELECT COUNT(*)::int c FROM usuario_negocios un JOIN usuarios u ON u.id = un.usuario_id WHERE un.negocio_id = $1 AND un.activo AND u.activo`, [negocioId]),
      pool.query(`SELECT COUNT(*)::int c FROM menu_productos WHERE negocio_id = $1 AND disponible AND NOT COALESCE(agotado, FALSE)`, [negocioId]),
    ]);
    const estadoModulo = modulo.rows[0]?.estado || 'no_contratado';
    const numMesasConfigurado = parseInt(cfg.rows[0]?.valor, 10);
    const usandoDefault = !Number.isInteger(numMesasConfigurado) || numMesasConfigurado < 1;
    const numMesas = usandoDefault ? 12 : Math.min(numMesasConfigurado, 500);
    const usuariosActivos = usuarios.rows[0].c;
    const productosActivos = productos.rows[0].c;
    const listo = estadoModulo === 'activo' && usuariosActivos >= 1 && productosActivos >= 1 && numMesas >= 1 && numMesas <= 500;
    res.json({
      moduloEstado: estadoModulo, numMesas, usandoDefault,
      usuariosActivos, productosActivos,
      estado: listo ? 'LISTO' : 'CONFIGURACION_PENDIENTE',
    });
  } catch (e) {
    console.error('[GET /api/superadmin/negocios/:id/restaurante-readiness] Error:', e.message);
    res.status(500).json({ error: 'Error al calcular el readiness' });
  }
});

// Número de mesas: entero estricto 1-500 (decimales y fuera de rango se
// rechazan). Reutiliza configuracion (clave restaurante_num_mesas que
// listarMesas ya lee); sin migración, sin tabla de mesas. Auditado.
app.put('/api/superadmin/negocios/:negocioId/restaurante-config', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  const { rows: existe } = await pool.query('SELECT 1 FROM negocios WHERE id = $1', [negocioId]);
  if (!existe.length) return res.status(404).json({ error: 'Negocio no encontrado' });
  const crudo = req.body?.numMesas;
  const numMesas = Number(crudo);
  if (!Number.isInteger(numMesas) || String(crudo).includes('.') || numMesas < 1 || numMesas > 500) {
    return res.status(400).json({ error: 'Número de mesas inválido: entero entre 1 y 500' });
  }
  try {
    const { rows: prev } = await pool.query(`SELECT valor FROM configuracion WHERE negocio_id = $1 AND clave = 'restaurante_num_mesas'`, [negocioId]);
    await actualizarConfiguracion({ restaurante_num_mesas: String(numMesas) }, negocioId);
    await registrarAuditoriaPlataforma({
      superadminId: req.usuarioId, accion: 'restaurante_num_mesas', negocioId,
      estadoAnterior: { numMesas: prev[0]?.valor ?? null }, estadoNuevo: { numMesas },
    });
    res.json({ ok: true, numMesas });
  } catch (e) {
    console.error('[PUT /api/superadmin/negocios/:id/restaurante-config] Error:', e.message);
    res.status(500).json({ error: 'Error al guardar el número de mesas' });
  }
});

app.patch('/api/superadmin/negocios/:negocioId/checklist', requireSuperadmin, async (req, res) => {
  const { checklist } = req.body;
  if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) return res.status(400).json({ error: 'Formato de checklist inválido' });
  if (Object.values(checklist).some(v => typeof v !== 'boolean')) return res.status(400).json({ error: 'Los valores del checklist deben ser boolean' });
  try {
    const resultado = await actualizarChecklistNegocioSuperadmin(req.params.negocioId, checklist, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json(resultado);
  } catch (e) {
    console.error('[PATCH /api/superadmin/negocios/:id/checklist] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el checklist' });
  }
});

// ---------------------------------------------------------------------
// Fase B -- Integraciones por negocio (Superadmin). Almacenamiento
// cifrado de credenciales y estado técnico, sin conexión real a Meta
// todavía (Embedded Signup / OAuth es Fase C). Ningún endpoint de esta
// sección devuelve access_token, IV ni auth tag en ninguna respuesta.
// ---------------------------------------------------------------------

app.get('/api/superadmin/negocios/:negocioId/integraciones', requireSuperadmin, async (req, res) => {
  if (!(await negocioExisteSuperadmin(req.params.negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  try {
    const integraciones = await obtenerIntegracionesNegocio(req.params.negocioId);
    res.json({ integraciones });
  } catch (e) {
    console.error('[GET /api/superadmin/negocios/:id/integraciones] Error:', e.message);
    res.status(500).json({ error: 'Error al obtener las integraciones' });
  }
});

// Clip por negocio (Incidente P0, Fase 7): guarda apiKey/apiSecret
// cifrados exclusivamente para ESTE negocio (integraciones_canal,
// canal='pagos' proveedor='clip'). Nunca se exponen de vuelta -- ni aquí
// ni en GET /integraciones -- el listado general ya excluye toda columna
// cifrada (ver COLUMNAS_SEGURAS en integracionesService.js).
app.put('/api/superadmin/negocios/:negocioId/integraciones/clip', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  const { apiKey, apiSecret } = req.body || {};
  if (typeof apiKey !== 'string' || !apiKey.trim()) return res.status(400).json({ error: 'apiKey requerido' });
  if (typeof apiSecret !== 'string' || !apiSecret.trim()) return res.status(400).json({ error: 'apiSecret requerido' });
  try {
    const resultado = await guardarCredencialesClip(negocioId, apiKey, apiSecret, req.usuarioId);
    res.json(resultado);
  } catch (e) {
    console.error('[PUT /api/superadmin/negocios/:id/integraciones/clip] Error:', e.message);
    res.status(500).json({ error: 'Error al guardar las credenciales de Clip' });
  }
});

// ─── Pagos multiempresa (Fase 4) — Superadmin → Negocios → Integraciones → Pagos ──
// Genérico para cualquier proveedor registrado en paymentProviders.js. No
// reemplaza la ruta de Clip de arriba (se deja por compatibilidad hacia
// atrás), pero a partir de aquí Clip es solo un caso más del registro
// genérico -- el panel nuevo debe usar estas rutas, no la de Clip.
app.get('/api/superadmin/proveedores-pago', requireSuperadmin, (req, res) => {
  res.json({ proveedores: listarProveedores() });
});

app.get('/api/superadmin/negocios/:negocioId/integraciones/pagos', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  try {
    res.json({ integraciones: await listarIntegracionesPago(negocioId) });
  } catch (e) {
    console.error('[GET /api/superadmin/negocios/:id/integraciones/pagos] Error:', e.message);
    res.status(500).json({ error: 'Error al obtener las integraciones de pago' });
  }
});

app.put('/api/superadmin/negocios/:negocioId/integraciones/pagos/:proveedor', requireSuperadmin, async (req, res) => {
  const { negocioId, proveedor } = req.params;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  if (!esProveedorValido(proveedor)) return res.status(400).json({ error: 'Proveedor no reconocido' });
  const { credenciales, ambiente } = req.body || {};
  if (!credenciales || typeof credenciales !== 'object') return res.status(400).json({ error: 'credenciales requerido' });
  try {
    const resultado = await guardarIntegracionPago(negocioId, proveedor, credenciales, { ambiente: ambiente === 'produccion' ? 'produccion' : 'sandbox', actualizadoPor: req.usuarioId });
    res.json(resultado);
  } catch (e) {
    console.error('[PUT /api/superadmin/negocios/:id/integraciones/pagos/:proveedor] Error:', e.message);
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/superadmin/negocios/:negocioId/integraciones/pagos/:proveedor/probar', requireSuperadmin, async (req, res) => {
  const { negocioId, proveedor } = req.params;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  if (!esProveedorValido(proveedor)) return res.status(400).json({ error: 'Proveedor no reconocido' });
  try {
    res.json(await probarIntegracionPago(negocioId, proveedor));
  } catch (e) {
    console.error('[POST .../pagos/:proveedor/probar] Error:', e.message);
    res.status(500).json({ error: 'Error al probar la conexión' });
  }
});

app.post('/api/superadmin/negocios/:negocioId/integraciones/pagos/:proveedor/principal', requireSuperadmin, async (req, res) => {
  const { negocioId, proveedor } = req.params;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  if (!esProveedorValido(proveedor)) return res.status(400).json({ error: 'Proveedor no reconocido' });
  const ok = await marcarProveedorPrincipal(negocioId, proveedor, req.usuarioId);
  if (!ok) return res.status(400).json({ error: 'No se pudo marcar como principal (¿está activo?)' });
  res.json({ ok: true });
});

app.post('/api/superadmin/negocios/:negocioId/integraciones/pagos/:proveedor/suspender', requireSuperadmin, async (req, res) => {
  const { negocioId, proveedor } = req.params;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  if (!esProveedorValido(proveedor)) return res.status(400).json({ error: 'Proveedor no reconocido' });
  const resultado = await suspenderIntegracionPago(negocioId, proveedor, req.usuarioId);
  if (!resultado.ok) return res.status(400).json(resultado);
  res.json(resultado);
});

app.post('/api/superadmin/negocios/:negocioId/integraciones/pagos/:proveedor/reactivar', requireSuperadmin, async (req, res) => {
  const { negocioId, proveedor } = req.params;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  if (!esProveedorValido(proveedor)) return res.status(400).json({ error: 'Proveedor no reconocido' });
  const resultado = await reactivarIntegracionPago(negocioId, proveedor, req.usuarioId);
  if (!resultado.ok) return res.status(400).json(resultado);
  res.json(resultado);
});

app.delete('/api/superadmin/negocios/:negocioId/integraciones/pagos/:proveedor', requireSuperadmin, async (req, res) => {
  const { negocioId, proveedor } = req.params;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  if (!esProveedorValido(proveedor)) return res.status(400).json({ error: 'Proveedor no reconocido' });
  const ok = await eliminarCredencialesPago(negocioId, proveedor, req.usuarioId);
  if (!ok) return res.status(404).json({ error: 'Integración no encontrada' });
  res.json({ ok: true });
});

app.get('/api/superadmin/negocios/:negocioId/integraciones/whatsapp', requireSuperadmin, async (req, res) => {
  if (!(await negocioExisteSuperadmin(req.params.negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  try {
    const integracion = await obtenerIntegracionNegocio(req.params.negocioId, 'whatsapp', 'meta');
    const estadoModulo = await obtenerEstadoModulo(req.params.negocioId, 'whatsapp');
    res.json({ integracion, estadoModulo: estadoModulo || 'no_contratado', conexionPendiente: hayIntentoPendiente(req.params.negocioId) });
  } catch (e) {
    console.error('[GET /api/superadmin/negocios/:id/integraciones/whatsapp] Error:', e.message);
    res.status(500).json({ error: 'Error al obtener la integración' });
  }
});

// PUT manual -- solo para pruebas internas y migraciones controladas.
// No se expone como formulario de "pegar token" en la UI normal
// (Fase C usará Embedded Signup en su lugar).
app.put('/api/superadmin/negocios/:negocioId/integraciones/whatsapp', requireSuperadmin, async (req, res) => {
  // Apagado por defecto -- esta vía manual solo existe para pruebas
  // internas y migraciones controladas (ver comentario arriba). En
  // producción la variable debe quedar ausente o en 'false'; nunca se
  // imprime su valor, solo se compara.
  if (process.env.ALLOW_MANUAL_INTEGRATION_CREDENTIALS !== 'true') {
    return res.status(403).json({ error: 'Configuración manual de credenciales de WhatsApp deshabilitada en este entorno' });
  }
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  const estadoModulo = await obtenerEstadoModulo(negocioId, 'whatsapp');
  if (!estadoModulo || estadoModulo === 'no_contratado') {
    return res.status(403).json({ error: 'El módulo de WhatsApp no está contratado para este negocio' });
  }
  if (estadoModulo === 'suspendido') {
    return res.status(403).json({ error: 'El módulo de WhatsApp está suspendido para este negocio' });
  }
  const { phoneNumberId, wabaId, businessId, displayPhoneNumber, accessToken, nombre } = req.body || {};
  if (typeof phoneNumberId !== 'string' || !phoneNumberId.trim()) return res.status(400).json({ error: 'phoneNumberId requerido' });
  if (typeof accessToken !== 'string' || !accessToken.trim()) return res.status(400).json({ error: 'accessToken requerido' });
  try {
    const resultado = await guardarCredencialesCifradas(
      negocioId, 'whatsapp', 'meta',
      { phoneNumberId, wabaId, businessId, displayPhoneNumber, accessToken, nombre },
      req.usuarioId
    );
    // Mismo criterio que el callback de Embedded Signup: guardar
    // credenciales nunca deja la integración en 'activo' por sí solo (ver
    // completarActivacionWhatsapp) -- se intenta completar la activación
    // real de inmediato también en esta vía manual, para no tener dos
    // rutas con comportamiento distinto.
    let activacion = null;
    try {
      activacion = await completarActivacionWhatsapp(negocioId, req.usuarioId);
    } catch (eActivacion) {
      console.error('[PUT /api/superadmin/negocios/:id/integraciones/whatsapp] Error al completar activación:', eActivacion.message);
    }
    res.json({ ...resultado, estado: activacion?.estado || resultado.estado, activacion });
  } catch (e) {
    console.error('[PUT /api/superadmin/negocios/:id/integraciones/whatsapp] Error:', e.message);
    res.status(500).json({ error: 'Error al guardar las credenciales' });
  }
});

app.patch('/api/superadmin/negocios/:negocioId/integraciones/whatsapp/estado', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  const { estado } = req.body || {};
  if (!ESTADOS_INTEGRACION_VALIDOS_API.includes(estado)) return res.status(400).json({ error: 'Estado inválido' });
  const estadoModulo = await obtenerEstadoModulo(negocioId, 'whatsapp');
  if (estado === 'activo' && (!estadoModulo || estadoModulo === 'no_contratado' || estadoModulo === 'suspendido')) {
    return res.status(403).json({ error: 'No se puede activar: el módulo de WhatsApp no está contratado o está suspendido' });
  }
  try {
    const resultado = await actualizarEstadoIntegracion(negocioId, 'whatsapp', 'meta', estado, req.usuarioId);
    if (!resultado.ok) return res.status(400).json({ error: resultado.error });
    res.json(resultado);
  } catch (e) {
    console.error('[PATCH /api/superadmin/negocios/:id/integraciones/whatsapp/estado] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el estado' });
  }
});

app.delete('/api/superadmin/negocios/:negocioId/integraciones/whatsapp/credenciales', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  if (req.body?.confirmar !== true) {
    return res.status(400).json({ error: 'Se requiere confirmación explícita ({ confirmar: true }) para eliminar credenciales' });
  }
  try {
    const resultado = await eliminarCredencialesIntegracion(negocioId, 'whatsapp', 'meta', req.usuarioId);
    if (!resultado.ok) return res.status(400).json({ error: resultado.error });
    res.json(resultado);
  } catch (e) {
    console.error('[DELETE /api/superadmin/negocios/:id/integraciones/whatsapp/credenciales] Error:', e.message);
    res.status(500).json({ error: 'Error al eliminar las credenciales' });
  }
});

// ---------------------------------------------------------------------
// Programa Tech Provider (META_INTEGRATION.md): vista de plataforma,
// diagnóstico de formularios y desconexión ordenada. Las dos primeras solo
// leen; la desconexión exige escribir la palabra de confirmación. Nada de lo
// que responden contiene un token, un PIN ni el secreto de la app.
// ---------------------------------------------------------------------
const claveLimiteSuperadmin = (prefijo) => (req) => `${prefijo}:${req.usuarioId || req.ip}`;

app.get('/api/superadmin/meta/resumen', requireSuperadmin,
  rateLimitMiddleware(claveLimiteSuperadmin('sa-meta-resumen'), 30, 60 * 1000), async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await resumenIntegracionesMeta());
    } catch (e) {
      console.error('[GET /api/superadmin/meta/resumen] Error:', e.message);
      res.status(500).json({ error: 'No se pudo leer el resumen de Meta' });
    }
  });

app.get('/api/superadmin/negocios/:negocioId/meta/formularios', requireSuperadmin,
  rateLimitMiddleware(claveLimiteSuperadmin('sa-meta-flows'), 10, 60 * 1000), async (req, res) => {
    const negocioId = req.params.negocioId;
    try {
      if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
      res.setHeader('Cache-Control', 'no-store');
      res.json(await diagnosticarFormularios(negocioId));
    } catch (e) {
      console.error('[GET /api/superadmin/negocios/:id/meta/formularios] Error:', e.message);
      res.status(500).json({ error: 'No se pudo diagnosticar los formularios' });
    }
  });

// Desconectar: retira la suscripción de la app a la WABA (si la credencial
// sirve), borra la credencial, deja la integración en 'desconectado' y LIBERA
// el número para reconectarlo. No llama a /deregister ni toca pedidos.
app.post('/api/superadmin/negocios/:negocioId/integraciones/whatsapp/desconectar', requireSuperadmin,
  rateLimitMiddleware(claveLimiteSuperadmin('sa-wa-desconectar'), 10, 60 * 1000), async (req, res) => {
    const negocioId = req.params.negocioId;
    try {
      if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
      if (req.body?.confirmar !== CONFIRMACION_DESCONEXION) {
        return res.status(400).json({ error: `Para desconectar escribe ${CONFIRMACION_DESCONEXION}` });
      }
      const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo : null;
      const r = await desconectarWhatsappNegocio(negocioId, { superadminId: req.usuarioId }, { motivo });
      if (!r.ok) return res.status(404).json({ error: r.error });
      res.json(r);
    } catch (e) {
      console.error('[POST /api/superadmin/negocios/:id/integraciones/whatsapp/desconectar] Error:', e.message);
      res.status(500).json({ error: 'No se pudo desconectar WhatsApp' });
    }
  });

// ---------------------------------------------------------------------
// Fase C -- Embedded Signup de Meta. No conecta números reales todavía
// (eso es una acción manual explícita posterior). El callback nunca
// confía en negocio_id del body -- solo en el que trae el state firmado
// y ya validado. Ningún log ni respuesta incluye access_token/code.
// ---------------------------------------------------------------------
// Configuración PÚBLICA únicamente -- nunca META_APP_SECRET, tokens, ni
// la llave de cifrado. Leída de process.env en cada request (runtime),
// nunca fijada en build ni hardcodeada.
app.get('/api/superadmin/meta/embedded-signup/config', requireSuperadmin, (req, res) => {
  const appId = process.env.META_APP_ID;
  const configId = process.env.META_CONFIG_ID;
  if (!appId || !configId) {
    return res.status(503).json({ error: 'Embedded Signup no está configurado en este entorno (falta META_APP_ID/META_CONFIG_ID)' });
  }
  res.json({ appId, configId, graphApiVersion: versionGraph() });
});

// Interruptor global de bot de WhatsApp por negocio (migración 019).
// Independiente del estado técnico de la integración -- puede haber
// credenciales válidas y el bot seguir apagado. Vista Superadmin:
// cualquier negocio, por :negocioId.
app.get('/api/superadmin/negocios/:negocioId/bot-whatsapp', requireSuperadmin, async (req, res) => {
  if (!(await negocioExisteSuperadmin(req.params.negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json({ botWhatsappActivo: await obtenerBotWhatsappActivoNegocio(req.params.negocioId) });
});

app.get('/api/superadmin/negocios/:negocioId/checklist-activacion-bot', requireSuperadmin, async (req, res) => {
  const chequeo = await obtenerChecklistActivacionBot(req.params.negocioId);
  if (!chequeo) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json(chequeo);
});

// Estado del sistema (Fase 6: diagnóstico y soporte). Solo lectura,
// agrega datos que ya existen -- ver obtenerDiagnosticoNegocio. La
// integración de WhatsApp se resuelve aquí con columnas ya filtradas
// (COLUMNAS_SEGURAS en integracionesService.js nunca incluye secretos).
app.get('/api/admin/diagnostico', requireAdminSeguro, async (req, res) => {
  const integracionWhatsapp = await obtenerIntegracionNegocio(req.negocioId, 'whatsapp', 'meta');
  const diagnostico = await obtenerDiagnosticoNegocio(req.negocioId, integracionWhatsapp);
  if (!diagnostico) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json(diagnostico);
});

// Vista propia del administrador (Fase 5: onboarding guiado) -- mismos
// datos que la versión de superadmin, autoservicio sobre req.negocioId.
app.get('/api/admin/checklist-activacion-bot', requireAdminSeguro, async (req, res) => {
  const chequeo = await obtenerChecklistActivacionBot(req.negocioId);
  if (!chequeo) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json(chequeo);
});

// Confirmaciones manuales del propio negocio (mensaje_inicial_revisado,
// prueba_manual_confirmada, aceptacion_administrador) -- mismas 3 claves
// que ya usa el checklist de activación de superadmin, mismo
// negocios.checklist JSONB. Solo permite tocar esas 3 claves desde
// autoservicio: cualquier otra (p. ej. las del checklist de instalación
// de superadmin) queda fuera de este endpoint a propósito.
const CLAVES_CHECKLIST_AUTOSERVICIO = ['mensaje_inicial_revisado', 'prueba_manual_confirmada', 'aceptacion_administrador'];
app.patch('/api/admin/checklist', requireAdminSeguro, async (req, res) => {
  const { checklist } = req.body || {};
  if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) return res.status(400).json({ error: 'Formato de checklist inválido' });
  const claves = Object.keys(checklist);
  if (!claves.length || claves.some(c => !CLAVES_CHECKLIST_AUTOSERVICIO.includes(c))) {
    return res.status(400).json({ error: `Solo se pueden actualizar: ${CLAVES_CHECKLIST_AUTOSERVICIO.join(', ')}` });
  }
  if (Object.values(checklist).some(v => typeof v !== 'boolean')) return res.status(400).json({ error: 'Los valores del checklist deben ser boolean' });
  try {
    const resultado = await actualizarChecklistNegocioSuperadmin(req.negocioId, checklist, req.usuarioId);
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json(resultado);
  } catch (e) {
    console.error('[PATCH /api/admin/checklist] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el checklist' });
  }
});

app.patch('/api/superadmin/negocios/:negocioId/bot-whatsapp', requireSuperadmin, async (req, res) => {
  const { activo } = req.body || {};
  if (typeof activo !== 'boolean') return res.status(400).json({ error: 'activo debe ser boolean' });
  // El checklist de activación (GET .../checklist-activacion-bot) es
  // asesor -- gatea el botón "Activar" en el panel, pero deliberadamente
  // NO bloquea esta API. Un negocio ya operando (p. ej. uno cuyo perfil
  // de configuración es anterior a este checklist) nunca debe quedar
  // atrapado sin poder reactivar su propio bot por un chequeo nuevo que
  // no puede verificarse contra sus datos reales de producción desde
  // este entorno de trabajo local.
  try {
    const resultado = await actualizarBotWhatsappActivoNegocio(req.params.negocioId, activo, { superadminId: req.usuarioId });
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json(resultado);
  } catch (e) {
    if (e.codigo === 'ASISTENTE_NO_DISPONIBLE') return res.status(409).json({ error: e.message, codigo: e.codigo, motivo: e.motivo });
    console.error('[PATCH /api/superadmin/negocios/:id/bot-whatsapp] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el interruptor del bot' });
  }
});

// Aviso previo a Embedded Signup estándar (Fase 6 -- preparación para
// primeros clientes): registra que el superadmin vio y aceptó
// explícitamente el aviso de migración antes de iniciar la conexión real
// con Meta. Solo auditoría -- nunca guarda número, token ni ningún dato
// sensible, solo negocio/usuario/fecha/versión del aviso. No bloquea
// /iniciar (ese endpoint sigue igual); el gate real es el modal en el
// panel, que no deja llamar a /iniciar sin pasar por aquí primero.
const AVISO_MIGRACION_WHATSAPP_VERSION = '1';
app.post('/api/superadmin/negocios/:negocioId/integraciones/whatsapp/aviso-migracion', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  await registrarAuditoriaPlataforma({
    superadminId: req.usuarioId, accion: 'aviso_migracion_whatsapp_aceptado', negocioId,
    contexto: { version: AVISO_MIGRACION_WHATSAPP_VERSION },
  });
  res.json({ ok: true, version: AVISO_MIGRACION_WHATSAPP_VERSION });
});

app.post('/api/superadmin/negocios/:negocioId/integraciones/whatsapp/iniciar', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  const estadoModulo = await obtenerEstadoModulo(negocioId, 'whatsapp');
  if (!estadoModulo || estadoModulo === 'no_contratado') {
    return res.status(403).json({ error: 'El módulo de WhatsApp no está contratado para este negocio' });
  }
  if (estadoModulo === 'suspendido') {
    return res.status(403).json({ error: 'El módulo de WhatsApp está suspendido para este negocio' });
  }
  // Ya no bloquea con 409: iniciar de nuevo simplemente reemplaza
  // cualquier intento previo de este negocio -- el state anterior (si
  // alguien lo usa después) se rechaza como "reemplazado" en el
  // callback (ver validarIntentoVigente). Esto evita quedar atorado
  // esperando el vencimiento de 10 minutos cuando un intento previo se
  // abandonó (popup cerrado, recarga de página, etc.).
  const state = crearState({ negocioId, superadminId: req.usuarioId });
  registrarIntentoPendiente(negocioId, state);
  await registrarAuditoriaPlataforma({
    superadminId: req.usuarioId, accion: 'integracion_embedded_signup_iniciado', negocioId,
    contexto: { canal: 'whatsapp', proveedor: 'meta' },
  });
  res.json({ state }); // appId/configId se obtienen aparte de GET /api/superadmin/meta/embedded-signup/config
});

// Cancela el intento pendiente vigente del negocio -- idempotente
// (llamarlo sin intento pendiente, o dos veces seguidas, sigue
// devolviendo 200). No toca integraciones ni credenciales, solo el
// rastreo efímero del intento en curso.
app.delete('/api/superadmin/negocios/:negocioId/integraciones/whatsapp/conexion-pendiente', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  cancelarIntentoPendiente(negocioId);
  await registrarAuditoriaPlataforma({
    superadminId: req.usuarioId, accion: 'integracion_embedded_signup_cancelado', negocioId,
    contexto: { canal: 'whatsapp', proveedor: 'meta' },
  });
  res.json({ ok: true });
});

app.get('/api/superadmin/negocios/:negocioId/integraciones/whatsapp/estado', requireSuperadmin, async (req, res) => {
  if (!(await negocioExisteSuperadmin(req.params.negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json({ estado: await obtenerEstadoIntegracion(req.params.negocioId, 'whatsapp', 'meta') });
});

// Plantilla del código de acceso de la tienda por WhatsApp (4-dic-2026):
// estado y alta en la cuenta de WhatsApp del negocio. Ver otpPlantillaWhatsapp.js.
registrarRutasPlantillaOtp(app, { requireSuperadmin, canalActual: canalDisponible });

// Una tarjeta de Rewards para varias sucursales (migración 186, 5-dic-2026):
// Superadmin une o separa; el panel solo lee con quién se comparte.
// Ver rewardsPrograma.js.
registrarRutasProgramaRewards(app, { requireSuperadmin, requireAdminSeguro, requireModulo });

// "Completar activación" / "Reintentar registro" -- ejecuta los dos pasos
// que Embedded Signup por sí solo no cubre (POST /register y POST
// /subscribed_apps, ver metaEmbeddedSignup.js) sobre credenciales YA
// guardadas, sin repetir el flujo de Embedded Signup ni tocar el
// access_token/identificadores existentes. Se usa tanto automáticamente
// tras un signup nuevo como manualmente para reintentar uno que quedó
// pendiente (p. ej. el incidente real del negocio Alora).
app.post('/api/superadmin/negocios/:negocioId/integraciones/whatsapp/completar-activacion', requireSuperadmin, async (req, res) => {
  const negocioId = req.params.negocioId;
  if (!(await negocioExisteSuperadmin(negocioId))) return res.status(404).json({ error: 'Negocio no encontrado' });
  try {
    const resultado = await completarActivacionWhatsapp(negocioId, req.usuarioId);
    if (!resultado.ok && resultado.error) return res.status(400).json({ error: resultado.error });
    res.json(resultado);
  } catch (e) {
    console.error('[POST /api/superadmin/negocios/:id/integraciones/whatsapp/completar-activacion] Error:', e.message);
    res.status(500).json({ error: 'Error al completar la activación' });
  }
});

// Sin requireSuperadmin -- el propio state firmado es la credencial (el
// navegador del superadmin es redirigido aquí por Meta, no llega con
// cookie de sesión del panel en todos los flujos). Nunca confía en
// negocio_id del body; solo en el que trae el state ya validado.
const MENSAJES_INTENTO_INVALIDO = {
  no_vigente: 'No hay una conexión pendiente vigente para este negocio',
  cancelado: 'Esta conexión fue cancelada',
  vencido: 'Esta conexión venció, inicia una nueva',
  reemplazado: 'Esta conexión fue reemplazada por un intento más reciente',
};


// ─── Autoservicio de WhatsApp para el negocio ────────────────────────────────
//
// Mismo flujo de Embedded Signup que ya usa Superadmin, con otro actor. NO se
// duplica el backend: el callback publico
// (/api/integraciones/whatsapp/meta/callback) es el mismo, y sigue derivando
// el negocio del `state` firmado -- nunca del cuerpo de la peticion. Eso es
// lo que permite que el popup de Meta responda a un endpoint sin sesion sin
// que nadie pueda conectar WhatsApp al negocio de otro.
//
// Aqui solo se agrega la puerta de entrada del cliente y la lectura de estado
// sin secretos.

// El negocio SIEMPRE sale de la sesion. Un negocioId en el cuerpo o en la
// query se ignora por completo: no es un dato, es un intento.
function requireAdminNegocio(req, res, next) {
  if (!puedeAdministrarWhatsapp(req.rol)) {
    return res.status(403).json({
      error: 'Solo un administrador del negocio puede conectar WhatsApp',
    });
  }
  next();
}

// Datos publicos que necesita el SDK de Meta en el navegador. No son
// secretos: el App ID viaja en cualquier integracion de Facebook Login.
app.get('/api/integraciones/whatsapp/config', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, (req, res) => {
  const appId = process.env.META_APP_ID || null;
  const configId = process.env.META_CONFIG_ID || null;   // la misma que usa Superadmin
  res.json({
    appId, configId,
    graphApiVersion: versionGraph(),
    listo: Boolean(appId && configId),
  });
});

// Arranca un intento. Devuelve el state firmado que el navegador le pasa a
// Meta y que volvera en el callback.
app.post('/api/integraciones/whatsapp/iniciar', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  const negocioId = req.negocioId;      // de la sesion, jamas del cuerpo
  try {
    const state = crearState({ negocioId, usuarioId: req.usuarioId });
    registrarIntentoPendiente(negocioId, state);
    res.json({ state });
  } catch (e) {
    console.error('[WA autoservicio] no se pudo iniciar:', e.message);
    res.status(500).json({ error: 'No pudimos preparar la conexion con Meta' });
  }
});

// Cancelar: el cliente cerro la ventana de Meta. Idempotente.
app.delete('/api/integraciones/whatsapp/conexion-pendiente', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, (req, res) => {
  cancelarIntentoPendiente(req.negocioId);
  res.json({ ok: true });
});

// Desconectar desde el propio negocio. Apagado hasta que la plataforma lo
// encienda (XABOR_WHATSAPP_DESCONEXION_AUTOSERVICIO=true): mientras tanto
// responde 404 y la desconexión la hace Superadmin. Sin requireModulo a
// propósito: un negocio con el módulo apagado debe poder retirar su número.
// El negocio sale de la sesión; la palabra de confirmación viaja en JSON, así
// que un formulario de otro sitio no puede dispararla.
app.post('/api/integraciones/whatsapp/desconectar', requireAuthSeguro, requireAdminNegocio,
  rateLimitMiddleware(req => `wa-desconectar:${req.negocioId || req.ip}`, 5, 60 * 1000), async (req, res) => {
    if (process.env.XABOR_WHATSAPP_DESCONEXION_AUTOSERVICIO !== 'true') {
      return res.status(404).json({ error: 'No disponible' });
    }
    if (req.body?.confirmar !== CONFIRMACION_DESCONEXION) {
      return res.status(400).json({ error: `Para desconectar escribe ${CONFIRMACION_DESCONEXION}` });
    }
    try {
      const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo : null;
      const r = await desconectarWhatsappNegocio(req.negocioId, { actorUsuarioId: req.usuarioId }, { motivo });
      if (!r.ok) return res.status(404).json({ error: r.error });
      cancelarIntentoPendiente(req.negocioId);
      res.json(r);
    } catch (e) {
      console.error('[WA autoservicio] desconectar:', e.message);
      res.status(500).json({ error: 'No pudimos desconectar WhatsApp' });
    }
  });

// Estado para pintar la seccion. Sin un solo secreto dentro.
app.get('/api/integraciones/whatsapp/estado', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    res.json(await estadoWhatsappNegocio(req.negocioId));
  } catch (e) {
    console.error('[WA autoservicio] estado:', e.message);
    res.status(500).json({ error: 'No pudimos leer el estado de la conexion' });
  }
});

// Verificar conexion: comprueba lo que ya sabemos sin mandar un mensaje real
// al cliente. Un "verificar" que le escribe a alguien no es una verificacion,
// es un mensaje no solicitado.
app.post('/api/integraciones/whatsapp/verificar', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    const estado = await estadoWhatsappNegocio(req.negocioId);
    // Mensajes sensibles al modo: en coexistence el registro se omite a
    // propósito y jamás se reporta como faltante (ver accionesFaltantes).
    const faltantes = accionesFaltantes(estado);

    // Coexistence: la evidencia de que el modo dual sigue vivo son los
    // campos oficiales del número (is_on_biz_app) -- se consultan con las
    // credenciales del negocio SOLO en este "Verificar conexión" (lectura
    // a Meta, jamás un mensaje al cliente). Sin credenciales resolubles no
    // se adivina: simplemente no se agrega ni quita nada.
    // La misma consulta dice si Meta todavía acepta la credencial, en
    // cualquier modo (31-oct-2026): antes, una credencial vencida contestaba
    // 401 aquí y el panel decía «Todo listo».
    if (estado.conectado) {
      try {
        const { obtenerCredencialesWhatsappNegocio } = await import('./services/database.js');
        const cred = await obtenerCredencialesWhatsappNegocio(req.negocioId);
        if (cred) {
          const { verificarModoNumero } = await import('./services/metaEmbeddedSignup.js');
          const modo = await verificarModoNumero(cred.phoneNumberId, cred.accessToken);
          if ((await registrarSondaDeNegocio(req.negocioId, modo)) === 'rechazada') {
            faltantes.push(FALTANTE_CREDENCIAL);
          } else if (estado.connectionMode === 'coexistence' && modo.ok && modo.isOnBizApp !== true) {
            faltantes.push('El numero ya no esta vinculado a la WhatsApp Business App del telefono.');
          }
        }
      } catch (eCoex) {
        console.error('[WA autoservicio] verificacion coexistence:', eCoex.message);
      }
    }

    await pool.query(
      `UPDATE integraciones_canal SET ultima_prueba_at = NOW(), ultima_prueba_ok = $2
        WHERE negocio_id = $1 AND canal = 'whatsapp'`,
      [req.negocioId, faltantes.length === 0]).catch(() => {});

    res.json({
      ok: faltantes.length === 0,
      mensaje: faltantes.length === 0 ? 'Todo listo' : 'Hay algo pendiente',
      acciones: faltantes,
      // Releído: la consulta pudo poner o quitar la marca de credencial
      // rechazada, y la tarjeta se pinta con este estado.
      estado: await estadoWhatsappNegocio(req.negocioId).catch(() => estado),
    });
  } catch (e) {
    const traducido = traducirErrorMeta(e);
    console.error('[WA autoservicio] verificar:', e.message);
    res.status(502).json({ ok: false, mensaje: traducido.mensaje });
  }
});

// Reintentar activación SIN repetir OAuth: si el Embedded Signup ya dejó
// credenciales completas (token + PNID + WABA) pero alguna etapa posterior
// falló (suscripción, verificación de modo), el negocio puede reintentar
// desde su panel. El connection_mode NO viene del frontend: la autoridad es
// el guardado en la integración canónica (completarActivacionWhatsapp lo lee
// de la fila cuando no se le pasa modo) -- un retry de coexistence jamás
// dispara /register. Tenant de la sesión, mismo trío de middlewares del
// autoservicio.
app.post('/api/integraciones/whatsapp/reintentar-activacion', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    const resultado = await completarActivacionWhatsapp(req.negocioId, req.usuarioId);
    if (!resultado.ok && resultado.error) return res.status(400).json({ error: resultado.error });
    res.json({ ok: resultado.ok, estado: resultado.estado, estadoNegocio: await estadoWhatsappNegocio(req.negocioId) });
  } catch (e) {
    console.error('[WA autoservicio] reintentar-activacion:', e.message);
    res.status(500).json({ error: 'No pudimos completar la activacion' });
  }
});

// ─── Menú automático de WhatsApp (autoservicio del negocio) ─────────────────
//
// El negocio_id sale SIEMPRE de req.negocioId (la sesión), nunca del cuerpo ni
// de la URL: un admin de un negocio no tiene forma de nombrar el menú de otro.
// Mismo trío de middlewares que el resto del autoservicio de WhatsApp, así que
// mesero/operador/repartidor reciben 403 por requireAdminNegocio.

app.get('/api/config/whatsapp/menu', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    res.json(await obtenerMenuNegocio(req.negocioId));
  } catch (e) {
    console.error('[Menu WA] estado:', e.message);
    res.status(500).json({ error: 'No pudimos leer la configuración de tu menú' });
  }
});

app.post('/api/config/whatsapp/menu', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  const { activo, frases } = req.body || {};
  try {
    const r = await guardarConfigMenu(req.negocioId, { activo, frases }, req.usuarioId);
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json(r.menu);
  } catch (e) {
    console.error('[Menu WA] guardar config:', e.message);
    res.status(500).json({ error: 'No pudimos guardar la configuración de tu menú' });
  }
});

// La imagen llega en base64 dentro del JSON, igual que /api/imagenes/enviar --
// se reutiliza el parser que ya existe en vez de meter multipart nuevo.
app.post('/api/config/whatsapp/menu/imagen', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio,
  rateLimitMiddleware(req => `menu-imagen:${req.negocioId}`, 10, 60 * 1000),
  async (req, res) => {
    const { base64, filename } = req.body || {};
    if (typeof base64 !== 'string' || !base64.trim()) {
      return res.status(400).json({ error: 'No recibimos ninguna imagen' });
    }
    let buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch {
      return res.status(400).json({ error: 'La imagen no se pudo leer' });
    }
    if (buffer.length > menuTamanoMaximoBytes()) {
      return res.status(413).json({ error: `La imagen pesa más de ${Math.round(menuTamanoMaximoBytes() / 1024 / 1024)} MB` });
    }
    try {
      // Multiimagen (050): sin imagenId agrega una PÁGINA nueva al final;
      // con imagenId reemplaza esa página (verificada como del negocio).
      const r = await guardarImagenMenu(req.negocioId, buffer, filename, req.usuarioId, { imagenId: req.body?.imagenId || null });
      if (!r.ok) return res.status(400).json({ error: r.error });
      res.json(r.menu);
    } catch (e) {
      console.error('[Menu WA] subir imagen:', e.message);
      res.status(500).json({ error: 'No pudimos guardar la imagen de tu menú' });
    }
  });

// Multiimagen (050): quitar UNA página. Si era la última, el servicio
// desactiva el menú de forma segura (jamás activo con cero imágenes).
app.delete('/api/config/whatsapp/menu/imagen/:imagenId', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    const r = await eliminarImagenMenuPagina(req.negocioId, req.params.imagenId, req.usuarioId);
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json(r.menu);
  } catch (e) {
    console.error('[Menu WA] eliminar página:', e.message);
    res.status(500).json({ error: 'No pudimos quitar esa página del menú' });
  }
});

// Multiimagen (050): reordenar páginas. `ids` debe ser exactamente el
// conjunto actual de páginas del negocio (el servicio lo valida).
app.post('/api/config/whatsapp/menu/imagenes/orden', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    const r = await reordenarImagenesMenu(req.negocioId, req.body?.ids, req.usuarioId);
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json(r.menu);
  } catch (e) {
    console.error('[Menu WA] reordenar páginas:', e.message);
    res.status(500).json({ error: 'No pudimos reordenar las páginas del menú' });
  }
});

// Multiimagen (050): vista previa de UNA página específica (misma política
// que la vista previa clásica: bytes por el backend, jamás una URL del
// bucket; el id se resuelve SIEMPRE dentro del negocio de la sesión).
app.get('/api/config/whatsapp/menu/imagen/:imagenId', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    const imagen = await leerImagenMenu(req.negocioId, req.params.imagenId);
    if (!imagen) return res.status(404).json({ error: 'Esa página del menú no existe' });
    res.setHeader('Content-Type', imagen.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${String(imagen.nombre).replace(/[\/"]/g, '_')}"`);
    res.send(imagen.buffer);
  } catch (e) {
    console.error('[Menu WA] vista previa de página:', e.message);
    res.status(500).json({ error: 'No pudimos mostrar esa página' });
  }
});

app.delete('/api/config/whatsapp/menu/imagen', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    const r = await eliminarImagenMenu(req.negocioId, req.usuarioId);
    if (!r.ok) return res.status(400).json({ error: r.error });
    res.json(r.menu);
  } catch (e) {
    console.error('[Menu WA] eliminar imagen:', e.message);
    res.status(500).json({ error: 'No pudimos quitar la imagen de tu menú' });
  }
});

// Vista previa. Sirve los bytes por el propio backend re-validando la sesión
// en cada request: nunca se le entrega al navegador la storage_key ni una URL
// del bucket. Con driver s3 se leen los bytes y se reenvían, para que la
// imagen del menú de un negocio no exista jamás como enlace compartible.
app.get('/api/config/whatsapp/menu/imagen', requireAuthSeguro, requireModulo('whatsapp'), requireAdminNegocio, async (req, res) => {
  try {
    const imagen = await leerImagenMenu(req.negocioId);
    if (!imagen) return res.status(404).json({ error: 'Todavía no has subido tu menú' });
    res.setHeader('Content-Type', imagen.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `inline; filename="${String(imagen.nombre).replace(/[\/"]/g, '_')}"`);
    res.send(imagen.buffer);
  } catch (e) {
    console.error('[Menu WA] vista previa:', e.message);
    res.status(500).json({ error: 'No pudimos mostrar tu menú' });
  }
});

app.post('/api/integraciones/whatsapp/meta/callback', async (req, res) => {
  const { state, code, phoneNumberId, wabaId, businessId, displayPhoneNumber } = req.body || {};
  // Modo de conexión: lo manda el frontend según la opción elegida, pero el
  // servidor lo valida contra la lista cerrada -- cualquier valor
  // desconocido cae a 'cloud_api' (el comportamiento seguro de siempre).
  // 'coexistence' NUNCA salta controles: al contrario, añade la
  // verificación is_on_biz_app antes de marcar 'activo'.
  const connectionMode = req.body?.connectionMode === 'coexistence' ? 'coexistence' : 'cloud_api';
  const consumido = validarYConsumirState(state);
  if (!consumido) {
    return res.status(400).json({ error: 'state inválido, vencido o ya utilizado' });
  }
  const { negocioId, superadminId, usuarioId: actorUsuarioId } = consumido;

  // La bitacora es importante, pero NO es la integracion. Si Meta ya devolvio
  // la WABA y el numero, y subscribe_apps ya funciono, tumbar la respuesta
  // porque no se pudo escribir una fila de auditoria empuja al cliente a
  // repetir todo el onboarding -- que es justo lo que paso en produccion con
  // Mapolato: 500 despues de que lo critico ya estaba hecho.
  //
  // Se intenta siempre, se registra el fallo con detalle, y se sigue. No es
  // un catch silencioso: deja rastro y no se traga la causa.
  // OJO: llama DIRECTAMENTE a registrarAuditoriaPlataforma. En df95af1 esta
  // función se llamaba a sí misma (recursión infinita -> RangeError: Maximum
  // call stack size exceeded) y ninguna auditoría del callback llegó a
  // escribirse en producción. Hay una prueba explícita que falla si vuelve.
  const auditar = async (datos) => {
    try {
      await registrarAuditoriaPlataforma({ superadminId, actorUsuarioId, ...datos });
    } catch (e) {
      const esBug = e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError;
      console.error(`[AUDITORIA]${esBug ? '[BUG]' : ''} no se pudo registrar "${datos.accion}" para el negocio ${datos.negocioId || negocioId}: ${e.message}`);
      if (esBug) console.error(e.stack);
    }
  };

  // El actor viaja por TODA la cadena de servicios. Sale del state ya
  // validado/consumido -- nunca del cuerpo de la petición.
  const actor = { superadminId, actorUsuarioId };

  // Capa de aplicación (además de la firma/vencimiento/uso único ya
  // verificados arriba): ¿sigue siendo ESTE el intento vigente del
  // negocio, o fue cancelado/reemplazado por uno más nuevo? Nunca se
  // registra el state completo, solo el motivo de rechazo.
  const vigente = validarIntentoVigente(negocioId, state);
  if (!vigente.ok) {
    await auditar({ accion: 'integracion_embedded_signup_fallido', negocioId,
      contexto: { motivo: vigente.motivo },
    });
    return res.status(400).json({ error: MENSAJES_INTENTO_INVALIDO[vigente.motivo] || 'Conexión pendiente inválida' });
  }

  if (typeof code !== 'string' || !code.trim()) {
    // Sin code: cancelación del usuario o respuesta incompleta de Meta --
    // el state ya quedó consumido arriba (uso único), no se toca el
    // estado técnico de la integración (se deja como estaba).
    limpiarIntentoPendiente(negocioId);
    return res.status(400).json({ error: 'Conexión cancelada o incompleta' });
  }
  // Verificación de activos contra Meta (metaVerificacionCallback.js). Con
  // 'apagado' -- el valor por omisión -- todo sigue exactamente igual. Solo
  // 'exigir' permite que falte phoneNumberId: lo descubre con el token.
  const modoVerificacion = await modoVerificacionNegocio(negocioId);
  const pnidNavegador = typeof phoneNumberId === 'string' ? phoneNumberId.trim() : '';
  if (!pnidNavegador && modoVerificacion !== 'exigir') {
    limpiarIntentoPendiente(negocioId);
    return res.status(400).json({ error: 'phoneNumberId requerido en la respuesta de Meta' });
  }

  try {
    if (pnidNavegador) {
      const dueno = await pool.query(
        `SELECT negocio_id FROM integraciones_canal WHERE canal = 'whatsapp' AND identificador = $1`,
        [pnidNavegador]
      );
      if (dueno.rows[0] && dueno.rows[0].negocio_id !== negocioId) {
        await actualizarEstadoIntegracion(negocioId, 'whatsapp', 'meta', 'error', actor).catch(() => {});
        limpiarIntentoPendiente(negocioId);
        return res.status(409).json({ error: 'Este phone_number_id ya está asociado a otro negocio' });
      }
    }

    const { accessToken } = await intercambiarCodigoPorToken(code);
    const verificacion = await aplicarVerificacion({ modo: modoVerificacion, accessToken, phoneNumberId, wabaId });
    if (verificacion.auditoria) {
      await auditar({ accion: 'integracion_activos_verificados', negocioId, contexto: verificacion.auditoria });
    }
    if (verificacion.rechazo) {
      // Se rechaza ANTES de guardar nada y sin degradar la integración que
      // el negocio ya tuviera funcionando.
      await auditar({ accion: 'integracion_embedded_signup_fallido', negocioId,
        contexto: { motivo: `verificacion_${verificacion.rechazo.motivo}` },
      });
      limpiarIntentoPendiente(negocioId);
      return res.status(verificacion.rechazo.status).json({ error: verificacion.rechazo.error });
    }
    const idsFinales = verificacion.ids;
    if (String(idsFinales.phoneNumberId || '').trim() !== pnidNavegador) {
      // 'exigir' guardará el número que confirmó Meta: se revisa que no sea
      // de otro negocio, igual que el del navegador arriba.
      const duenoMeta = await pool.query(
        `SELECT negocio_id FROM integraciones_canal WHERE canal = 'whatsapp' AND identificador = $1`,
        [String(idsFinales.phoneNumberId || '').trim()]
      );
      if (duenoMeta.rows[0] && duenoMeta.rows[0].negocio_id !== negocioId) {
        await auditar({ accion: 'integracion_embedded_signup_fallido', negocioId,
          contexto: { motivo: 'numero_de_otro_negocio' },
        });
        limpiarIntentoPendiente(negocioId);
        return res.status(409).json({ error: 'Este phone_number_id ya está asociado a otro negocio' });
      }
    }
    const { displayPhoneNumber: numeroMeta, ...extrasMeta } = verificacion.extras;
    const resultado = await guardarCredencialesCifradas(
      negocioId, 'whatsapp', 'meta',
      { phoneNumberId: idsFinales.phoneNumberId, wabaId: idsFinales.wabaId, businessId,
        displayPhoneNumber: numeroMeta || displayPhoneNumber, accessToken, ...extrasMeta },
      actor
    );
    await auditar({ accion: 'integracion_embedded_signup_completado', negocioId,
      contexto: { phoneNumberId: idsFinales.phoneNumberId, wabaId: idsFinales.wabaId || null, businessId: businessId || null },
    });
    limpiarIntentoPendiente(negocioId);

    // Intento automático, una sola vez, de completar la activación real
    // (POST /register + POST /subscribed_apps) -- guardarCredencialesCifradas
    // ya NO deja la integración en 'activo' solo por tener el token, así
    // que sin este intento el número quedaría "pendiente" en Meta igual
    // que en el incidente real de Alora. Si falla aquí, el estado queda
    // en 'pendiente_activacion' y el propio Superadmin puede reintentar
    // sin repetir el Embedded Signup (ver ruta "completar-activacion").
    let activacion = null;
    try {
      activacion = await completarActivacionWhatsapp(negocioId, actor, { connectionMode });
    } catch (eActivacion) {
      console.error('[POST /api/integraciones/whatsapp/meta/callback] Error al completar activación:', eActivacion.message);
    }

    res.json({ ok: true, estado: activacion?.estado || resultado.estado, connectionMode, activacion });
  } catch (e) {
    console.error('[POST /api/integraciones/whatsapp/meta/callback] Error:', e.message);
    await actualizarEstadoIntegracion(negocioId, 'whatsapp', 'meta', 'error', actor).catch(() => {});
    await auditar({ accion: 'integracion_embedded_signup_fallido', negocioId,
      contexto: { motivo: 'error_intercambio_o_guardado' },
    });
    limpiarIntentoPendiente(negocioId);
    res.status(502).json({ error: 'No se pudo completar la conexión con Meta' });
  }
});

app.get('/api/superadmin/auditoria', requireSuperadmin, async (req, res) => {
  const { limit, offset, negocioId } = req.query;
  const auditoria = await obtenerAuditoriaPlataforma({ limit, offset, negocioId: negocioId || null });
  res.json(auditoria);
});

// ─── Central de Operaciones (Superadmin) ────────────────────────────────────
// Implementación/acompañamiento de negocios a escala: listado con pipeline,
// ficha agregada, checklist operativo, estado de onboarding, campos de
// implementación y sesiones temporales de soporte. Ver
// services/centralOperaciones.js para el contrato completo.

app.get('/api/superadmin/central/negocios', requireSuperadmin, async (req, res) => {
  const { buscar = '', onboarding = '', estado = '', plan = '', revision = '', atencion = '', responsable = '', orden = '', limit, offset } = req.query;
  res.json(await listarNegociosCentral({
    buscar: String(buscar), onboarding: String(onboarding), estado: String(estado),
    plan: String(plan), revision: String(revision), atencion: String(atencion),
    responsable: String(responsable), orden: String(orden), limit, offset,
  }));
});

app.get('/api/superadmin/negocios/:negocioId/ficha', requireSuperadmin, async (req, res) => {
  const ficha = await obtenerFichaNegocio(req.params.negocioId);
  if (!ficha) return res.status(404).json({ error: 'Negocio no encontrado' });
  res.json(ficha);
});

app.patch('/api/superadmin/negocios/:negocioId/onboarding', requireSuperadmin, async (req, res) => {
  const { estado } = req.body || {};
  if (!estado) return res.status(400).json({ error: 'estado requerido' });
  try {
    const r = await actualizarOnboardingEstado(req.params.negocioId, String(estado), req.usuarioId);
    if (!r) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json({ ok: true, ...r });
  } catch (e) {
    if (e.code === 'ESTADO_INVALIDO' || e.code === 'ESTADO_AUTOMATICO') return res.status(400).json({ error: e.message });
    console.error('[Central] onboarding:', e.message);
    res.status(500).json({ error: 'Error al actualizar el estado de onboarding' });
  }
});

app.patch('/api/superadmin/negocios/:negocioId/checklist-operativo/:paso', requireSuperadmin, async (req, res) => {
  try {
    const r = await actualizarPasoChecklistOperativo(req.params.negocioId, req.params.paso, req.body || {}, req.usuarioId);
    if (!r) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json({ ok: true, paso: r });
  } catch (e) {
    if (['PASO_INVALIDO', 'ESTADO_INVALIDO', 'PASO_AUTOMATICO'].includes(e.code)) return res.status(400).json({ error: e.message });
    console.error('[Central] checklist-operativo:', e.message);
    res.status(500).json({ error: 'Error al actualizar el paso' });
  }
});

app.patch('/api/superadmin/negocios/:negocioId/implementacion', requireSuperadmin, async (req, res) => {
  try {
    const r = await actualizarImplementacion(req.params.negocioId, req.body || {}, req.usuarioId);
    if (!r) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json({ ok: true, implementacion: r });
  } catch (e) {
    console.error('[Central] implementacion:', e.message);
    res.status(500).json({ error: 'Error al actualizar la implementación' });
  }
});

// Entrar como soporte: emite la sesión temporal (cookie httpOnly con flag
// sop) y redirige al panel del negocio. La cookie REEMPLAZA la sesión de
// superadmin en el navegador — al salir (o expirar), el superadmin vuelve a
// iniciar su sesión normal. rate limit bajo: es una acción administrativa
// puntual, no un flujo de alto volumen.
app.post('/api/superadmin/negocios/:negocioId/sesion-soporte', requireSuperadmin,
  rateLimitMiddleware(req => `soporte:${req.usuarioId}`, 20, 60 * 1000), async (req, res) => {
  const { motivo } = req.body || {};
  const r = await crearSesionSoporte(req.usuarioId, req.params.negocioId, motivo ? String(motivo).slice(0, 300) : null);
  if (!r) return res.status(404).json({ error: 'Negocio no encontrado' });
  setCookieSesion(res, r.token);
  // El token nunca viaja en el cuerpo — solo como cookie httpOnly.
  res.json({ ok: true, negocio: r.negocio, expiresAt: r.expiresAt });
});

app.get('/api/superadmin/sesiones-soporte', requireSuperadmin, async (req, res) => {
  const { negocioId, vigentes, limit } = req.query;
  res.json(await listarSesionesSoporte({
    negocioId: negocioId ? String(negocioId) : null,
    soloVigentes: vigentes === 'true' || vigentes === '1',
    limit,
  }));
});

// ─── Prospectos comerciales (Superadmin) ───────────────────────────────────
// Exclusivo de Superadmin -- un admin o staff de negocio nunca debe ver
// leads de otros negocios ni de la plataforma en general. requireSuperadmin
// ya valida esto en backend (no solo ocultando la UI).
app.get('/api/superadmin/prospectos', requireSuperadmin, async (req, res) => {
  const { estado, ciudad, tipoNegocio, busqueda, limit, offset } = req.query;
  const prospectos = await obtenerProspectosComerciales({ estado, ciudad, tipoNegocio, busqueda, limit, offset });
  res.json(prospectos);
});

app.get('/api/superadmin/prospectos/:id', requireSuperadmin, async (req, res) => {
  const prospecto = await obtenerProspectoComercialPorId(req.params.id);
  if (!prospecto) return res.status(404).json({ error: 'Prospecto no encontrado' });
  res.json(prospecto);
});

const ESTADOS_PROSPECTO_VALIDOS_API = ['nuevo', 'contactado', 'demo_agendada', 'seguimiento', 'convertido', 'descartado'];
app.patch('/api/superadmin/prospectos/:id', requireSuperadmin, async (req, res) => {
  const cambios = {};
  const body = req.body || {};
  if (body.estado !== undefined) {
    if (!ESTADOS_PROSPECTO_VALIDOS_API.includes(body.estado)) return res.status(400).json({ error: 'Estado inválido' });
    cambios.estado = body.estado;
  }
  if (body.responsable !== undefined) {
    if (body.responsable !== null && (typeof body.responsable !== 'string' || body.responsable.length > 120)) {
      return res.status(400).json({ error: 'Responsable inválido' });
    }
    cambios.responsable = body.responsable ? body.responsable.trim() : null;
  }
  if (body.notasInternas !== undefined) {
    if (body.notasInternas !== null && (typeof body.notasInternas !== 'string' || body.notasInternas.length > 4000)) {
      return res.status(400).json({ error: 'Notas inválidas' });
    }
    cambios.notas_internas = body.notasInternas ? body.notasInternas.trim() : null;
  }
  if (body.fechaUltimoSeguimiento !== undefined) {
    if (body.fechaUltimoSeguimiento !== null && !/^\d{4}-\d{2}-\d{2}$/.test(body.fechaUltimoSeguimiento)) {
      return res.status(400).json({ error: 'Fecha inválida' });
    }
    cambios.fecha_ultimo_seguimiento = body.fechaUltimoSeguimiento || null;
  }
  try {
    const actualizado = await actualizarProspectoComercial(req.params.id, cambios, req.usuarioId);
    if (!actualizado) return res.status(404).json({ error: 'Prospecto no encontrado' });
    res.json(actualizado);
  } catch (e) {
    if (e.code === 'ESTADO_INVALIDO') return res.status(400).json({ error: 'Estado inválido' });
    console.error('[PATCH /api/superadmin/prospectos/:id] Error:', e.message);
    res.status(500).json({ error: 'No se pudo actualizar el prospecto' });
  }
});

// ─── Red de Repartidores (Superadmin) ──────────────────────────────────────
// Exclusivo de Superadmin -- requireSuperadmin ya valida esto en backend.
// Todas las consultas aquí se llaman SIN negocioId a propósito: el
// Superadmin ve la red completa entre negocios (ver nota junto a
// cambiarEstadoRepartidor en database.js). El equivalente para un
// negocio-admin vive en /api/admin/repartidores/:id/estado más abajo, y ese
// SIEMPRE pasa el negocioId de su propia sesión.
app.get('/api/superadmin/red-repartidores/resumen', requireSuperadmin, async (req, res) => {
  const negocioId = req.query.negocioId || null;
  res.json(await obtenerResumenRosterRepartidores(negocioId));
});

// ─── Central de reparto (Superadmin, Frente B) ──────────────────────────────
// Vista operativa cross-negocio de los servicios de reparto: estado
// derivado (buscando/asignado/recogido/entregado/incidencia), tiempo
// transcurrido, ofertas enviadas y filtros por negocio/repartidor/estado/
// fecha. Solo lectura -- las acciones (reofertar, reasignar) siguen
// viviendo en sus flujos existentes.
app.get('/api/superadmin/red-repartidores/central', requireSuperadmin, async (req, res) => {
  const { estado, negocioId, repartidorId, desde, hasta, limit, offset } = req.query;
  try {
    res.json(await obtenerCentralReparto({
      estado: estado ? String(estado) : '', negocioId: negocioId ? String(negocioId) : '',
      repartidorId: repartidorId ? String(repartidorId) : '',
      desde: desde ? String(desde) : null, hasta: hasta ? String(hasta) : null,
      limit, offset,
    }));
  } catch (e) {
    console.error('[Central reparto] Error:', e.message);
    res.status(500).json({ error: 'Error al consultar la central de reparto' });
  }
});

// ─── Configuración de red de repartidores POR NEGOCIO (Frente B) ────────────
// Solo el admin del negocio (o una sesión de soporte) la lee y edita.
// requireModulo('repartidores'): la pantalla solo existe para negocios con
// el módulo habilitado. Un negocio sin fila = comportamiento legado.
app.get('/api/config/red-repartidores', requireAdminSeguro, requireModulo('repartidores'), async (req, res) => {
  const config = await obtenerConfigRed(req.negocioId);
  // undefined = error real de lectura (distinto de "sin configurar" = null).
  if (config === undefined) return res.status(500).json({ error: 'Error al leer la configuración de la red' });
  // camposDeclarativos: qué campos captura la API pero el motor todavía NO
  // ejecuta -- cualquier interfaz debe mostrarlos como "declarativo /
  // próximamente", nunca como plenamente funcionales.
  res.json({ config, camposDeclarativos: CAMPOS_DECLARATIVOS_RED });
});

app.put('/api/config/red-repartidores', requireAdminSeguro, requireModulo('repartidores'), async (req, res) => {
  try {
    const config = await guardarConfigRed(req.negocioId, req.body || {});
    res.json({ ok: true, config });
  } catch (e) {
    if (e.code === 'CONFIG_INVALIDA') return res.status(400).json({ error: e.message });
    console.error('[RedNegocio] Error guardando config:', e.message);
    res.status(500).json({ error: 'Error al guardar la configuración de la red' });
  }
});

// Solicitud MANUAL de repartidor para un pedido concreto (modo
// solicitud_automatica=false, o reoferta explícita). El folio se valida
// contra el negocio de la sesión (folio ajeno = 404 idéntico a
// inexistente). La respuesta confirma la SOLICITUD, no la aceptación: las
// ofertas viajan por WhatsApp y la aceptación llega por token, igual que en
// el flujo automático.
app.post('/api/pedidos/:folio/solicitar-repartidor', requireAdminSeguro, requireModulo('repartidores'),
  rateLimitMiddleware(req => `solicitar-rep:${req.negocioId}`, 30, 60 * 1000), async (req, res) => {
  const pedido = obtenerPedidoPorId(req.params.folio, req.negocioId);
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  const { esPedidoElegibleParaRedRepartidores } = await import('./orders/orderManager.js');
  if (!esPedidoElegibleParaRedRepartidores(pedido)) {
    return res.status(409).json({ error: 'El pedido no es elegible para la red (canal, modalidad o estado)' });
  }
  const configRed = await obtenerConfigRed(req.negocioId);
  const evaluacion = evaluarSolicitudRed(pedido, configRed, 'manual');
  if (!evaluacion.procede) {
    return res.status(409).json({ error: `No se puede solicitar repartidor: ${evaluacion.razon}` });
  }
  const { notificarRepartidoresPorWA } = await import('./channels/whatsapp-meta.js');
  // Se espera el resultado para poder responder con la verdad (idempotencia
  // interna incluida: repartidores ya notificados para este folio no
  // reciben una segunda oferta).
  await notificarRepartidoresPorWA(pedido, { origen: 'manual' });
  res.json({ ok: true, folio: pedido.id, evaluacion: evaluacion.razon });
});

// ─────────────────────────────────────────────────────────────────────────────
// POS — Envíos / Pedidos a domicilio
// Un operador captura pedidos telefónicos / de mostrador. NO es un motor
// paralelo: reutiliza registrarPedido/emitirPedido (folio, comanda,
// impresión, tablero), pagosService (enlace con guard de duplicado),
// notificarRepartidoresPorWA (red validada) y cancelarPedidoActivo. El único
// diferencial es canal='pos' / origen='manual'. negocioId SIEMPRE de la
// sesión (req.negocioId), jamás del body.
// ─────────────────────────────────────────────────────────────────────────────

// Estados de entrega visibles, derivados del modelo real (datos.entrega_estado
// del portal del repartidor + estado del pedido). Nunca crea estados nuevos.
function estadoEntregaPOS(pedido) {
  if (pedido.estado === 'cancelado') return 'cancelado';
  if (pedido.estado === 'entregado') return 'entregado';
  const sub = pedido.datos?.entrega_estado || pedido.entrega_estado || null;
  if (sub) return sub; // asignado | recogido | en_camino | entregado
  if (pedido.datos?.repartidor_id || pedido.repartidor_id) return 'asignado';
  return 'sin_repartidor';
}

function vistaEnvioPOS(pedido) {
  const c = pedido.cliente || pedido.datos?.cliente || {};
  return {
    folio: pedido.id || pedido.folio,
    creadoAt: pedido.timestamp || pedido.created_at,
    modalidad: pedido.modalidad || pedido.datos?.modalidad,
    canal: pedido.canal || pedido.datos?.canal,
    estado: pedido.estado,
    entregaEstado: estadoEntregaPOS(pedido),
    cliente: c.nombre || null,
    telefono: c.telefono || null,
    colonia: c.colonia || null,
    total: Number(pedido.total ?? pedido.datos?.total ?? 0),
    costoEnvio: Number(pedido.costo_envio ?? pedido.datos?.costo_envio ?? 0),
    formaPago: pedido.forma_pago || pedido.datos?.forma_pago || null,
    // Dólares: con cuánto paga y el cambio en pesos que hay que llevar.
    cobroDolares: textoCobroEnDolares(pedido) || textoCobroEnDolares(pedido.datos) || null,
    pagoConfirmado: pedido.pago_confirmado === true || pedido.datos?.pago_confirmado === true,
    repartidorNombre: pedido.datos?.repartidor_nombre || pedido.repartidor_nombre || null,
  };
}

// POST /api/pos/promociones/previsualizar — qué promoción le tocaría al
// carrito del POS (mostrador o envíos) tal como está. SOLO LECTURA: mismo
// motor y mismos argumentos que el alta (services/promoCarritoPOS.js), pero no
// crea, reserva ni registra nada. El total que vale lo fija el alta.
app.post('/api/pos/promociones/previsualizar', requireAuthSeguro, requireModulo('pos'),
  rateLimitMiddleware(req => `pos-promo-preview:${req.negocioId}:${req.usuarioId || '-'}`, 240, 60 * 1000), async (req, res) => {
  if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
    return res.status(401).json({ error: 'Sesión inválida — no se pudo determinar el negocio' });
  }
  try {
    const { previsualizarPromosCarrito } = await import('./services/promoCarritoPOS.js');
    const b = req.body || {};
    res.json({ ok: true, ...(await previsualizarPromosCarrito(req.negocioId, {
      items: b.items, modalidad: b.modalidad, telefono: b.telefono, costoEnvio: b.costoEnvio,
    })) });
  } catch (e) {
    if (e.status === 400 || e instanceof POSValidacionError || e instanceof ModificadoresError) {
      return res.status(400).json({ error: e.message, codigo: e.codigo });
    }
    console.error('[POS] Vista previa de promociones falló:', e.message);
    res.status(500).json({ error: 'No se pudo calcular la promoción' });
  }
});

// POST /api/pos/pedidos — crear pedido POS (recoger | domicilio)
app.post('/api/pos/pedidos', requireAuthSeguro, requireModulo('pos'), (req, res, next) => {
  if (String(req.body?.tipo) === 'domicilio') return requireModuloEnAltasPublicas('repartidores')(req, res, next);
  next();
}, async (req, res) => {
  if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
    return res.status(401).json({ error: 'Sesión inválida — no se pudo determinar el negocio' });
  }
  const negocioId = req.negocioId;
  const idemKey = req.headers['idempotency-key'] || req.body?.idempotencyKey || null;

  // Idempotencia: doble clic / reintento devuelve el MISMO folio, sin crear
  // un segundo pedido. La clave se reserva antes de cualquier await, así que
  // dos clics simultáneos no pueden colarse los dos (ver reservarIdempotencia).
  const reserva = reservarIdempotencia(negocioId, idemKey);
  if (!reserva.reservado) {
    let folio = reserva.folio;
    if (!folio && reserva.enCurso) {
      // La creación del primer request sigue en vuelo: se espera su folio en
      // vez de crear un segundo pedido. Si aquella falló, se sigue de largo
      // y este request crea normalmente.
      try { folio = await reserva.enCurso; } catch { folio = null; }
    }
    const yaExiste = folio ? obtenerPedidoPorId(folio, negocioId) : null;
    if (yaExiste) return res.json({ ok: true, pedido: yaExiste, idempotente: true });
  }

  try {
    const { tipo, cliente, direccion, items, costoEnvio, descuento, motivo_descuento, formaPago, notas,
            usd_recibido, pesos_recibidos, tipo_cambio_visto } = req.body || {};
    // Dólares (4-nov-2026): Recoger y Domicilio también. Se captura desde ya
    // con cuántos dólares (y, si completa, pesos) paga el cliente, para que la
    // Caja y el repartidor sepan el cambio. Las mismas reglas que «Cobrar»
    // (services/dolares.js), validadas ANTES de crear el pedido.
    let envioUsd = null;
    if (formaPago === FORMA_DOLARES) {
      const cfgUsd = await configDolares(negocioId);
      const rechazar = (status, cuerpo) => {
        if (reserva.reservado) reserva.liberar(new Error(cuerpo.error));
        return res.status(status).json(cuerpo);
      };
      if (!dolaresCobrables(cfgUsd)) return rechazar(400, { error: motivoSinDolares(cfgUsd), code: 'DOLARES_APAGADOS' });
      if (leerTipoCambio(tipo_cambio_visto) !== cfgUsd.tipo_cambio) {
        return rechazar(409, { error: `El tipo de cambio ahora es $${cfgUsd.tipo_cambio.toFixed(2)}: revisa el cambio antes de crear el pedido`,
          code: 'TIPO_CAMBIO_CAMBIO', tipo_cambio: cfgUsd.tipo_cambio });
      }
      try { envioUsd = { usd: leerDolaresRecibidos(usd_recibido), pesos: leerPesosRecibidos(pesos_recibidos), tipo_cambio: cfgUsd.tipo_cambio }; }
      catch (e) { return rechazar(400, { error: e.message, code: e.code }); }
    }
    // Recalcular precios SIEMPRE desde el menú del propio negocio (rechaza
    // productos ajenos / no disponibles) — nunca se confía en el total del
    // frontend.
    const { items: itemsValidados, subtotal } = await recalcularItemsDesdeMenu(negocioId, items);
    // Promociones automáticas por el MOTOR ÚNICO (canal 'pos'). Un descuento
    // manual del cajero (si lo hubo) se conserva y se SUMA al promocional.
    // Fail-safe: si el motor falla, el pedido sale solo con el descuento manual.
    let descuentoPromo = 0, promocionesPos = [], costoEnvioFinal = Number(costoEnvio) || 0,
      envioBasePos = Number(costoEnvio) || 0, envioGratisPos = false;
    try {
      const { calcularPromociones } = await import('./services/tiendaPromociones.js');
      const promo = await calcularPromociones({
        negocioId, subtotal, items: itemsValidados,
        costoEnvio: Number(costoEnvio) || 0, modalidad: String(tipo) === 'domicilio' ? 'domicilio' : 'recoger',
        canal: 'pos', telefono: cliente?.telefono || null,
      });
      descuentoPromo = Math.max(0, Number(promo.descuento) || 0);
      costoEnvioFinal = Math.max(0, Number(promo.envio) || 0);
      envioGratisPos = promo.envioGratis === true;
      promocionesPos = (promo.aplicadas || []).map(a => ({
        id: a.id, campaniaId: a.campaniaId || null,
        nombre: a.nombre, tipo: a.tipo, valor: a.valor,
        base_calculo: a.baseCalculo, descuento: a.descuento,
        envio_gratis: a.envioGratis === true, automatica: a.automatica,
        unidades: a.unidadesBeneficiadas || 0,
        acumulable: a.acumulable, prioridad: a.prioridad, codigo: a.codigo || null,
      }));
    } catch (e) { console.error('[POS] motor de promociones falló:', e.message); }
    // El POS histórico topaba el importe manual al subtotal. Conservamos esa
    // semántica para no rechazar ventas antiguas ni crear descuentos mayores
    // que la venta; el importe guardado es el efectivamente aplicado.
    const descuentoManual = Math.min(subtotal, Math.max(0, Number(descuento) || 0));
    const autorizacionManual = autorizarDescuento({
      rol: req.rol, subtotal, descuento: descuentoManual, motivo: motivo_descuento, requiereMotivo: false,
    });
    if (!autorizacionManual.ok) {
      if (reserva.reservado) reserva.liberar(new Error(autorizacionManual.mensaje));
      return res.status(autorizacionManual.status).json({
        error: autorizacionManual.mensaje, codigo: autorizacionManual.codigo,
      });
    }
    const descuentoTotal = Math.min(subtotal, descuentoManual + descuentoPromo);
    const promoTotalAplicado = Math.min(descuentoTotal, redondear(
      promocionesPos.reduce((s, p) => s + (Number(p.descuento) || 0), 0)));
    const descuentoManualAplicado = Math.max(0, redondear(descuentoTotal - promoTotalAplicado));
    const orden = construirOrdenPOS({
      negocioId, tipo, items: itemsValidados, subtotal,
      costoEnvio: costoEnvioFinal, descuento: descuentoTotal, cliente, direccion, formaPago, notas,
    });
    orden.envio_base = envioBasePos;
    orden.envio_gratis = envioGratisPos;
    if (promocionesPos.length) orden.promociones = promocionesPos;
    if (descuentoManualAplicado > 0) {
      orden.motivo_descuento = autorizacionManual.motivo;
      orden.descuento_tipo = 'monto_fijo';
      orden.descuento_valor = descuentoManualAplicado;
      orden.descuento_por = req.usuarioId || null;
    }
    orden.descuentos = construirDesgloseDescuentos({
      manual: descuentoManualAplicado > 0 ? {
        monto: descuentoManualAplicado, tipo: 'monto_fijo', motivo: autorizacionManual.motivo,
        autorizadoPor: req.usuarioId || null,
      } : null,
      promociones: promocionesPos,
      rewards: null,
    });
    // Dólares: con el total YA final (envío, promociones y descuento), igual
    // que «Cobrar». Si no alcanza, no se crea el pedido.
    if (envioUsd) {
      try {
        const calc = calcularCobroDolares({ total: orden.total, usd: envioUsd.usd, tipoCambio: envioUsd.tipo_cambio, pesos: envioUsd.pesos });
        orden.pago_dolares = calc.pago_dolares;
        orden.cambio = calc.cambio;
      } catch (e) {
        if (reserva.reservado) reserva.liberar(e);
        return res.status(400).json({ error: e.message, code: e.code, necesarios: e.necesarios ?? null, total: orden.total });
      }
    }

    const pedido = await registrarPedido(orden, 'pos');
    emitirPedido(pedido).catch(e => console.error(`[Pedido] emitirPedido(${pedido.id}) fallo sin emitir efectos externos: ${e.message}`)); // comanda + impresión + tablero (no bloquea si no hay impresora)
    if (reserva.reservado) reserva.confirmar(pedido.id);
    else recordarIdempotencia(negocioId, idemKey, pedido.id);

    // Persistencia en historial (mismo patrón que presencial: upsertCliente
    // antes de guardarPedido por la FK pedidos.telefono → clientes.telefono).
    (async () => {
      try {
        const { upsertCliente, guardarPedido } = await import('./services/database.js');
        await upsertCliente(orden.cliente.telefono, orden.cliente.nombre, negocioId);
        await guardarPedido(orden.cliente.telefono, pedido, negocioId);
      } catch (e) {
        console.error('[POS] Error persistiendo pedido POS en historial:', e.message);
      }
    })();

    console.log(`[POS Audit] pedido_pos_creado negocio=${negocioId} usuario=${req.usuarioId} folio=${pedido.id} tipo=${tipo} total=${pedido.total}`);
    res.json({ ok: true, pedido });
  } catch (e) {
    // El pedido no llegó a existir: se libera la clave para que un reintento
    // del operador sí pueda crearlo (y para no dejar esperando a un request
    // gemelo que hubiera quedado en cola detrás de esta reserva).
    if (reserva.reservado) reserva.liberar(e);
    if (e instanceof POSValidacionError) return res.status(400).json({ error: e.message, codigo: e.codigo });
    // Seleccion de modificadores invalida (grupo requerido vacio, minimo,
    // maximo, opcion ajena o no disponible): es un 400 del operador, no un
    // fallo del servidor.
    if (e instanceof ModificadoresError) return res.status(400).json({ error: e.message, codigo: e.codigo });
    console.error('[POS] Error creando pedido POS:', e.message);
    res.status(500).json({ error: 'No se pudo crear el pedido' });
  }
});

// GET /api/pos/envios — envíos activos del negocio (domicilio y recoger POS)
// Solo lo que sigue vivo: lo cancelado o entregado se consulta en el
// historial. La memoria se llena al arrancar con todo lo no entregado de
// cualquier fecha, así que sin este filtro cada reinicio revolvía los envíos
// del día con enlaces vencidos de semanas atrás. `deHoy` separa lo del día
// operativo de lo que quedó sin cerrar en días anteriores.
app.get('/api/pos/envios', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  const tz = await zonaHorariaNegocio(req.negocioId);
  const hoy = fechaOperativaHoy(tz);
  const pedidos = obtenerPedidos(req.negocioId)
    .filter(p => (p.canal === 'pos') || (p.modalidad || '').includes('domicilio'))
    .filter(p => p.estado !== 'cancelado' && p.estado !== 'entregado')
    .map(p => {
      // Sin `timestamp` legible se queda arriba, como siempre. Un programado
      // cuenta por el día para el que se programó, igual que en el tablero.
      const instante = p.timestamp ? new Date(p.timestamp) : null;
      const sinFecha = !instante || Number.isNaN(instante.getTime());
      const deHoy = sinFecha || esDelDiaOperativo(p, hoy, i => fechaOperativaDe(i, tz));
      return { ...vistaEnvioPOS(p), deHoy };
    });
  res.json({ envios: pedidos });
});

// GET /api/pos/envios/:folio — detalle (tenant-checked: folio ajeno = 404)
app.get('/api/pos/envios/:folio', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  const pedido = obtenerPedidoPorId(req.params.folio, req.negocioId);
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  res.json({ pedido });
});

// POST /api/pos/envios/:folio/enlace-pago — reutiliza pagosService (guard de
// enlace vigente: NO genera un segundo checkout si ya hay uno).
app.post('/api/pos/envios/:folio/enlace-pago', requireAuthSeguro, requireModulo('pos'),
  rateLimitMiddleware(req => `pos-enlace:${req.negocioId}`, 30, 60 * 1000), async (req, res) => {
  const pedido = obtenerPedidoPorId(req.params.folio, req.negocioId);
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  try {
    const r = await crearEnlacePago({
      negocioId: req.negocioId, pedidoId: pedido.id, actor: req.usuarioId,
      idempotencyKey: req.headers['idempotency-key'] || null,
    });
    console.log(`[POS Audit] ${r.reutilizado ? 'pago_link_reutilizado' : 'pago_link_generado'} negocio=${req.negocioId} usuario=${req.usuarioId} folio=${pedido.id}`);
    // Nunca se loguea la URL/token; solo se devuelve al operador que la pidió.
    res.json({ ok: true, url: r.url, estado: r.estado, reutilizado: r.reutilizado,
      mensaje: r.reutilizado ? 'Este pedido ya tenía un enlace de pago vigente' : 'Enlace de pago generado' });
  } catch (e) {
    if (e instanceof PedidoInvalidoError) return res.status(409).json({ error: e.message });
    if (e instanceof SinProveedorPrincipalError) return res.status(409).json({ error: 'Este negocio no tiene un proveedor de pago principal activo' });
    console.error('[POS] Error enlace de pago:', e.message);
    res.status(500).json({ error: 'No se pudo generar el enlace de pago' });
  }
});

// POST /api/pos/envios/:folio/solicitar-repartidor — mismo flujo validado de
// la red (plantilla v2, aceptación atómica, portal). No modifica Meta.
app.post('/api/pos/envios/:folio/solicitar-repartidor', requireAdminSeguro, requireModulo('repartidores'),
  rateLimitMiddleware(req => `pos-solicitar-rep:${req.negocioId}`, 30, 60 * 1000), async (req, res) => {
  const pedido = obtenerPedidoPorId(req.params.folio, req.negocioId);
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  const { esPedidoElegibleParaRedRepartidores } = await import('./orders/orderManager.js');
  if (!esPedidoElegibleParaRedRepartidores(pedido)) {
    return res.status(409).json({ error: 'El pedido no es elegible para la red (canal, modalidad o estado)' });
  }
  const configRed = await obtenerConfigRed(req.negocioId);
  const evaluacion = evaluarSolicitudRed(pedido, configRed, 'manual');
  if (!evaluacion.procede) {
    return res.status(409).json({ error: `No se puede solicitar repartidor: ${evaluacion.razon}` });
  }
  const { notificarRepartidoresPorWA } = await import('./channels/whatsapp-meta.js');
  await notificarRepartidoresPorWA(pedido, { origen: 'manual' });
  console.log(`[POS Audit] repartidor_solicitado negocio=${req.negocioId} usuario=${req.usuarioId} folio=${pedido.id}`);
  res.json({ ok: true, folio: pedido.id, evaluacion: evaluacion.razon });
});

// POST /api/pos/envios/:folio/cancelar — reutiliza cancelarPedidoActivo (no
// borra; conserva historial). Requiere admin y motivo.
app.post('/api/pos/envios/:folio/cancelar', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const pedido = obtenerPedidoPorId(req.params.folio, req.negocioId);
  if (!pedido) return res.status(404).json({ error: 'Pedido no encontrado' });
  if (pedido.pago_confirmado === true) return res.status(409).json({ error: 'No se puede cancelar un pedido ya pagado sin una regla explícita' });
  if (pedido.estado === 'entregado') return res.status(409).json({ error: 'No se puede cancelar un pedido ya entregado' });
  const motivo = String(req.body?.motivo || '').trim();
  if (!motivo) return res.status(400).json({ error: 'El motivo de cancelación es obligatorio' });
  const ok = await cancelarPedidoActivo(pedido.id, motivo, req.negocioId, req.usuarioId);
  if (!ok) return res.status(409).json({ error: 'No se pudo cancelar (el pedido ya no está activo)' });
  actualizarEstadoPedido(pedido.id, 'cancelado', req.negocioId);
  console.log(`[POS Audit] pedido_pos_cancelado negocio=${req.negocioId} usuario=${req.usuarioId} folio=${pedido.id} motivo="${motivo.slice(0,80)}"`);
  res.json({ ok: true });
});

app.get('/api/superadmin/red-repartidores/roster', requireSuperadmin, async (req, res) => {
  const { negocioId, estado, actividad, busqueda, page, pageSize } = req.query;
  if (estado && !ESTADOS_REPARTIDOR_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'Estado inválido' });
  }
  const resultado = await obtenerRosterRepartidores({
    negocioId: negocioId || null,
    estado: estado || null,
    actividad: actividad || null,
    soloDuplicados: req.query.soloDuplicados === 'true',
    busqueda: busqueda || null,
    page: page ? parseInt(page, 10) : 1,
    pageSize: pageSize ? parseInt(pageSize, 10) : 50,
  });
  res.json(resultado);
});

app.get('/api/superadmin/red-repartidores/duplicados', requireSuperadmin, async (req, res) => {
  res.json(await detectarDuplicadosRepartidor(req.query.negocioId || null));
});

app.get('/api/superadmin/red-repartidores/roster/:id', requireSuperadmin, async (req, res) => {
  const detalle = await obtenerDetalleRepartidor(req.params.id, null);
  if (!detalle) return res.status(404).json({ error: 'Repartidor no encontrado' });
  res.json(detalle);
});

app.patch('/api/superadmin/red-repartidores/roster/:id/estado', requireSuperadmin, async (req, res) => {
  const { estado } = req.body || {};
  if (!ESTADOS_REPARTIDOR_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'Estado inválido' });
  }
  const actualizado = await cambiarEstadoRepartidor(req.params.id, estado, {});
  if (!actualizado) return res.status(404).json({ error: 'Repartidor no encontrado' });
  // Fase C: evento de tiempo real -- payload mínimo, nunca teléfono.
  try {
    broadcastSuperadmin({ tipo: 'red_repartidores_estado_cambiado', repartidorId: actualizado.id, negocioId: actualizado.negocio_id, estado: actualizado.estado });
    if (actualizado.negocio_id) broadcastNegocio(actualizado.negocio_id, { tipo: 'red_repartidores_estado_cambiado', repartidorId: actualizado.id, estado: actualizado.estado }, { soloAdmin: true });
  } catch (e) {
    console.error('[WS] Error emitiendo red_repartidores_estado_cambiado:', e.message);
  }
  res.json(actualizado);
});

app.patch('/api/superadmin/red-repartidores/roster/:id/perfil', requireSuperadmin, async (req, res) => {
  const { nombre, ciudad, zona, vehiculo } = req.body || {};
  const cambios = {};
  if (nombre !== undefined) {
    if (typeof nombre !== 'string' || !nombre.trim()) return res.status(400).json({ error: 'Nombre inválido' });
    cambios.nombre = nombre.trim();
  }
  if (ciudad !== undefined) cambios.ciudad = ciudad ? String(ciudad).trim() : null;
  if (zona !== undefined) cambios.zona = zona ? String(zona).trim() : null;
  if (vehiculo !== undefined) cambios.vehiculo = vehiculo ? String(vehiculo).trim() : null;
  const actualizado = await editarPerfilRepartidor(req.params.id, cambios, {});
  if (!actualizado) return res.status(404).json({ error: 'Repartidor no encontrado o sin cambios válidos' });
  res.json(actualizado);
});

app.get('/api/superadmin/red-repartidores/servicios', requireSuperadmin, async (req, res) => {
  const { negocioId, desde, hasta, page, pageSize } = req.query;
  const resultado = await obtenerServiciosReparto({
    negocioId: negocioId || null,
    desde: desde || null,
    hasta: hasta || null,
    page: page ? parseInt(page, 10) : 1,
    pageSize: pageSize ? parseInt(pageSize, 10) : 50,
  });
  res.json(resultado);
});

app.get('/api/superadmin/red-repartidores/servicios/:folio', requireSuperadmin, async (req, res) => {
  const detalle = await obtenerDetalleServicioReparto(req.params.folio, null);
  if (!detalle) return res.status(404).json({ error: 'Servicio no encontrado' });
  res.json(detalle);
});

// ─── Red de Repartidores — Fase D: Métricas y ranking (Superadmin) ─────────
// negocioId es OPCIONAL para Superadmin (cross-negocio por diseño, igual que
// el resto de este módulo) -- la ruta de negocio-admin equivalente vive más
// abajo y SIEMPRE usa req.negocioId de la sesión, nunca el query param.
function _parametrosMetricasDesdeQuery(req, negocioIdForzado) {
  return {
    negocioId: negocioIdForzado !== undefined ? negocioIdForzado : (req.query.negocioId || null),
    ciudad: req.query.ciudad || null,
    zona: req.query.zona || null,
    repartidorId: req.query.repartidorId || null,
    desde: req.query.desde || null,
    hasta: req.query.hasta || null,
  };
}

app.get('/api/superadmin/red-repartidores/metricas', requireSuperadmin, async (req, res) => {
  const resultado = await obtenerMetricasRedRepartidores(_parametrosMetricasDesdeQuery(req));
  if (!resultado) return res.status(500).json({ error: 'Error calculando métricas' });
  res.json(resultado);
});

app.get('/api/superadmin/red-repartidores/ranking', requireSuperadmin, async (req, res) => {
  const { negocioId, ciudad, zona, desde, hasta } = req.query;
  const resultado = await obtenerRankingRepartidores({
    negocioId: negocioId || null, ciudad: ciudad || null, zona: zona || null, desde: desde || null, hasta: hasta || null,
  });
  res.json(resultado);
});

app.get('/api/superadmin/red-repartidores/ranking/exportar.csv', requireSuperadmin, async (req, res) => {
  const { negocioId, ciudad, zona, desde, hasta } = req.query;
  const { rankingElegible, muestraInsuficiente, suspendidosOBaja } = await obtenerRankingRepartidores({
    negocioId: negocioId || null, ciudad: ciudad || null, zona: zona || null, desde: desde || null, hasta: hasta || null,
  });
  const todas = [...rankingElegible, ...muestraInsuficiente, ...suspendidosOBaja];
  const columnas = [
    { titulo: 'Repartidor', valor: (f) => f.nombre },
    // Nombre legible como etiqueta principal -- el UUID se conserva aparte
    // como identificador interno, nunca como la única referencia al negocio.
    { titulo: 'Negocio', valor: (f) => f.negocioNombre },
    { titulo: 'NegocioId', valor: (f) => f.negocioId },
    { titulo: 'Ciudad', valor: (f) => f.ciudad || '' },
    { titulo: 'Zona', valor: (f) => f.zona || '' },
    { titulo: 'Estado', valor: (f) => f.estadoRepartidor },
    { titulo: 'Ofrecidos', valor: (f) => f.serviciosOfrecidos },
    { titulo: 'Aceptados', valor: (f) => f.serviciosAceptados },
    { titulo: 'Entregados', valor: (f) => f.serviciosEntregados },
    { titulo: 'Rechazados', valor: (f) => f.serviciosRechazados === null ? 'No disponible' : f.serviciosRechazados },
    { titulo: 'Ignorados', valor: (f) => f.serviciosIgnorados },
    { titulo: 'TasaAceptacion', valor: (f) => f.tasaAceptacion == null ? '' : (f.tasaAceptacion * 100).toFixed(1) + '%' },
    { titulo: 'TasaFinalizacion', valor: (f) => f.tasaFinalizacion == null ? '' : (f.tasaFinalizacion * 100).toFixed(1) + '%' },
    { titulo: 'TiempoPromedioAceptacionSeg', valor: (f) => f.tiempoPromedioAceptacionSeg == null ? '' : Math.round(f.tiempoPromedioAceptacionSeg) },
    { titulo: 'UltimaActividad', valor: (f) => f.ultimaActividad || '' },
    { titulo: 'PosibleDuplicado', valor: (f) => f.posibleDuplicado ? 'sí' : 'no' },
  ];
  const csv = filasARegistrosCSV(todas, columnas);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ranking-repartidores.csv"');
  res.send('﻿' + csv);
});

// ─── Integraciones (claves de API configurables desde panel) ──────────────────
const INT_CLAVES = [
  'wa_token','wa_phone_id','wa_verify_token','wa_admin_numero',
  'anthropic_api_key',
  'vapid_public_key','vapid_private_key','vapid_email',
];

// Fix de seguridad (aislamiento de integraciones por negocio): ambas rutas
// antes llamaban a obtenerConfiguracion()/actualizarConfiguracion() SIN
// negocioId, lo que disparaba su fallback interno a
// resolverNegocioActualId() -- hardcodeado a 'nonna-maye' -- sin importar
// qué negocio tuviera la sesión. Cualquier admin autenticado (de CUALQUIER
// negocio) leía y podía sobrescribir la configuración global de Nonna
// Maye (WhatsApp/Clip/Facturapi/Anthropic/VAPID). Ahora ambas exigen
// req.negocioId explícito -- nunca se acepta un negocio_id del body/query,
// nunca hay fallback a ningún negocio por defecto.
app.get('/api/admin/integraciones', requireAdminSeguro, async (req, res) => {
  if (!(await negocioEstaActivo(req.negocioId))) {
    return res.status(403).json({ error: 'Negocio suspendido o inactivo' });
  }
  const cfg = await obtenerConfiguracion(req.negocioId);
  const result = {};
  INT_CLAVES.forEach(k => {
    const val = cfg['int_' + k] || '';
    // Enmascarar: mostrar solo últimos 4 caracteres. Vacío = "pendiente de
    // configuración" para ESTE negocio -- nunca se copia ni se infiere del
    // valor de otro negocio.
    result[k] = val.length > 8 ? '••••••••' + val.slice(-4) : (val ? '••••' : '');
  });
  res.json(result);
});

app.put('/api/admin/integraciones', requireAdminSeguro, async (req, res) => {
  if (!(await negocioEstaActivo(req.negocioId))) {
    return res.status(403).json({ error: 'Negocio suspendido o inactivo' });
  }
  const cambios = {};
  for (const [k, v] of Object.entries(req.body)) {
    if (!INT_CLAVES.includes(k)) continue;
    if (!v || v.startsWith('••••')) continue; // no sobreescribir con máscara
    cambios['int_' + k] = v.trim();
  }
  const ok = await actualizarConfiguracion(cambios, req.negocioId);
  if (!ok) return res.status(500).json({ error: 'Error al guardar' });
  // cargarIntegraciones() recarga el caché global EN MEMORIA que usa el
  // motor del bot (getIntegracion/enviarMensaje automático) -- ese caché
  // sigue leyendo exclusivamente el negocio hardcodeado en
  // NEGOCIO_ACTUAL_SLUG ('nonna-maye'), sin importar qué negocio acaba de
  // guardar aquí. Si guardó Nonna Maye, su bot recoge el cambio de
  // inmediato (comportamiento sin cambios). Si guardó cualquier OTRO
  // negocio, esta recarga es un no-op sobre los datos de Nonna Maye --
  // nunca copia, mezcla ni expone nada del negocio que acaba de guardar.
  // Migrar el motor del bot a credenciales por negocio es un cambio mayor,
  // fuera de alcance de este ciclo (ver reporte).
  await cargarIntegraciones();
  res.json({ ok: true });
});

// Interruptor global de bot de WhatsApp por negocio (migración 019) --
// vista del administrador del propio negocio. req.negocioId viene
// EXCLUSIVAMENTE de la sesión ya validada por requireAdminSeguro --
// nunca de un parámetro que el cliente pudiera manipular, así que un
// admin de OTRO negocio no puede alcanzar este recurso (ni con 403 ni
// con éxito accidental: estructuralmente no hay forma de dirigirlo a
// otro negocio). Staff queda fuera por el rol mínimo 'admin'.
// La lectura sí está disponible para todo el staff autenticado porque el
// estado general determina el estado visible de cada conversación.
async function estadoBotParaPanel(req,res) {
  res.set('Cache-Control','private, no-store');
  try {
    const {leerEstadoBotPanel}=await import('./services/estadoBotPanel.js');
    res.json(await leerEstadoBotPanel(pool,req.negocioId));
  } catch {res.status(503).json({error:'No se pudo comprobar el estado del bot. Reintenta.'});}
}
app.get('/api/bot-whatsapp', requireAdminSeguro, requireModulo('whatsapp'), estadoBotParaPanel);

app.get('/api/admin/bot-whatsapp', requireAdminSeguro, estadoBotParaPanel);

app.patch('/api/admin/bot-whatsapp', requireAdminSeguro, async (req, res) => {
  const { activo } = req.body || {};
  if (typeof activo !== 'boolean') return res.status(400).json({ error: 'activo debe ser boolean' });
  // Ver nota equivalente en PATCH /api/superadmin/.../bot-whatsapp: el
  // checklist gatea el botón en el panel, no esta API.
  try {
    const resultado = await actualizarBotWhatsappActivoNegocio(req.negocioId, activo, { actorUsuarioId: req.usuarioId });
    if (!resultado) return res.status(404).json({ error: 'Negocio no encontrado' });
    res.json(resultado);
  } catch (e) {
    if (e.codigo === 'ASISTENTE_NO_DISPONIBLE') return res.status(409).json({ error: e.message, codigo: e.codigo, motivo: e.motivo });
    console.error('[PATCH /api/admin/bot-whatsapp] Error:', e.message);
    res.status(500).json({ error: 'Error al actualizar el interruptor del bot' });
  }
});

// ─── Pagos multiempresa (Fase 5/6) — panel del negocio ───────────────────────
// A diferencia de Superadmin, el panel del negocio NUNCA ve ni edita
// credenciales de proveedor -- solo puede ver el estado general (nombre,
// activo/principal, sin ningún campo cifrado) y administrar sus propios
// métodos de pago (habilitar/deshabilitar, instrucciones de transferencia,
// orden). Configurar/objetivo un proveedor nuevo sigue siendo exclusivo de
// Superadmin (ver rutas /api/superadmin/negocios/:id/integraciones/pagos*).
app.get('/api/config/pagos', requireAuthSeguro, async (req, res) => {
  try {
    const [metodos, principal] = await Promise.all([
      obtenerMetodosPagoDisponibles(req.negocioId),
      obtenerProveedorPrincipal(req.negocioId),
    ]);
    res.json({
      metodosDisponibles: metodos,
      proveedorPrincipal: principal ? { proveedor: principal.proveedor, ambiente: principal.ambiente } : null,
    });
  } catch (e) {
    console.error('[GET /api/config/pagos] Error:', e.message);
    res.status(500).json({ error: 'Error al obtener la configuración de pagos' });
  }
});

// ─── Dólares en el mostrador (services/dolares.js) ──────────────────────────
// El cajero LEE lo vigente para pintar el botón y calcular el cambio; solo el
// administrador lo cambia. El cobro no confía en lo que la pantalla leyó: la
// ruta de cobro lo vuelve a leer y rechaza si no coincide.
app.get('/api/pos/dolares', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  try {
    const cfg = await configDolares(req.negocioId);
    res.json({ activo: cfg.activo, tipo_cambio: cfg.tipo_cambio, actualizado_at: cfg.actualizado_at, usd_max: USD_MAX_POR_COBRO });
  } catch (e) {
    console.error('[GET /api/pos/dolares] Error:', e.message);
    res.json({ activo: false, tipo_cambio: null, actualizado_at: null, usd_max: USD_MAX_POR_COBRO });
  }
});

app.get('/api/admin/dolares', requireAdminSeguro, async (req, res) => {
  try {
    const [cfg, historial] = await Promise.all([configDolares(req.negocioId), historialDolares(req.negocioId)]);
    res.json({ ...cfg, historial, rango: { min: TIPO_CAMBIO_MIN, max: TIPO_CAMBIO_MAX } });
  } catch (e) {
    console.error('[GET /api/admin/dolares] Error:', e.message);
    res.status(500).json({ error: 'No se pudo leer la configuración de dólares' });
  }
});

app.put('/api/admin/dolares', requireAdminSeguro, async (req, res) => {
  try {
    const r = await guardarDolares(req.negocioId, {
      activo: req.body?.activo, tipoCambio: req.body?.tipo_cambio,
      confirmarSalto: req.body?.confirmar_salto === true, usuarioId: req.usuarioId || null,
    });
    // Los paneles abiertos repintan el botón de Cobrar sin recargar.
    if (!r.sin_cambios) broadcastNegocio(req.negocioId, { tipo: 'dolares_actualizado', activo: r.activo, tipo_cambio: r.tipo_cambio });
    res.json({ ok: true, ...r, historial: await historialDolares(req.negocioId) });
  } catch (e) {
    if (e.code === 'TIPO_CAMBIO_SALTO') {
      return res.status(409).json({ error: e.message, code: e.code, anterior: e.anterior, nuevo: e.nuevo });
    }
    if (['TIPO_CAMBIO_INVALIDO', 'TIPO_CAMBIO_FUERA_DE_RANGO', 'TIPO_CAMBIO_REQUERIDO', 'ACTIVO_INVALIDO'].includes(e.code)) {
      return res.status(400).json({ error: e.message, code: e.code });
    }
    console.error('[PUT /api/admin/dolares] Error:', e.message);
    res.status(500).json({ error: 'No se pudo guardar la configuración de dólares' });
  }
});

app.get('/api/admin/integraciones/pagos', requireAdminSeguro, async (req, res) => {
  try {
    res.json({ integraciones: await listarIntegracionesPago(req.negocioId) });
  } catch (e) {
    console.error('[GET /api/admin/integraciones/pagos] Error:', e.message);
    res.status(500).json({ error: 'Error al obtener las integraciones de pago' });
  }
});

app.get('/api/admin/metodos-pago', requireAdminSeguro, async (req, res) => {
  try {
    res.json({ metodos: await listarMetodosPagoNegocio(req.negocioId) });
  } catch (e) {
    console.error('[GET /api/admin/metodos-pago] Error:', e.message);
    res.status(500).json({ error: 'Error al obtener los métodos de pago' });
  }
});

// habilitar/deshabilitar y editar instrucciones -- nunca elige proveedor ni
// toca integracion_id aquí (eso es consecuencia de marcar principal en
// Superadmin, no una edición manual del panel del negocio).
app.put('/api/admin/metodos-pago/:tipo', requireAdminSeguro, async (req, res) => {
  const { tipo } = req.params;
  const { habilitado, instrucciones, orden, disponibleParaBot, disponibleParaOperador } = req.body || {};
  if (typeof habilitado !== 'boolean') return res.status(400).json({ error: 'habilitado debe ser boolean' });
  if (tipo === 'enlace_pago') {
    return res.status(400).json({ error: 'enlace_pago se activa automáticamente al marcar un proveedor como principal en Superadmin, no se edita aquí' });
  }
  try {
    const existentes = await listarMetodosPagoNegocio(req.negocioId);
    const actual = existentes.find(m => m.tipo === tipo) || {};
    const resultado = await guardarMetodoPagoNegocio(req.negocioId, tipo, {
      habilitado,
      integracionId: actual.integracion_id || null,
      instrucciones: instrucciones && typeof instrucciones === 'object' ? instrucciones : (actual.instrucciones || {}),
      orden: Number.isFinite(orden) ? orden : (actual.orden ?? 0),
      disponibleParaBot: typeof disponibleParaBot === 'boolean' ? disponibleParaBot : (actual.disponible_para_bot ?? true),
      disponibleParaOperador: typeof disponibleParaOperador === 'boolean' ? disponibleParaOperador : (actual.disponible_para_operador ?? true),
    });
    res.json(resultado);
  } catch (e) {
    console.error('[PUT /api/admin/metodos-pago/:tipo] Error:', e.message);
    res.status(400).json({ error: e.message });
  }
});

// ─── Enlace de pago manual (Fase 8) ──────────────────────────────────────────
// Vía genérica para que un operador/admin genere el enlace desde un pedido
// del panel (no solo el agente de WhatsApp) -- misma función idempotente
// pagosService.crearEnlacePago, así que un doble clic nunca duplica cobros.
app.post('/api/admin/pedido/:folio/enlace-pago', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  try {
    const resultado = await crearEnlacePago({
      negocioId: req.negocioId, pedidoId: req.params.folio, actor: req.usuarioId,
    });
    res.json(resultado);
  } catch (e) {
    if (e instanceof SinProveedorPrincipalError) return res.status(409).json({ error: e.message, code: e.code });
    if (e instanceof PedidoInvalidoError) return res.status(404).json({ error: e.message, code: e.code });
    console.error('[POST /api/admin/pedido/:folio/enlace-pago] Error:', e.message);
    res.status(500).json({ error: 'Error al generar el enlace de pago' });
  }
});

app.get('/api/admin/pedido/:folio/pagos', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  try {
    res.json({ pagos: await listarPagosPorPedido(req.negocioId, req.params.folio) });
  } catch (e) {
    console.error('[GET /api/admin/pedido/:folio/pagos] Error:', e.message);
    res.status(500).json({ error: 'Error al obtener los pagos del pedido' });
  }
});

// ─── Conciliación manual de transferencia (Fase 12/13) ───────────────────────
// Transferencia manual no tiene webhook ni API que confirme el pago solo --
// un admin verifica el depósito en el banco por fuera de Xabor y aquí
// registra esa confirmación. Solo admin (nunca staff/operador): es la
// acción que efectivamente marca un pedido como pagado sin evidencia
// verificable por el sistema, a diferencia de Clip (re-verificado vía API).
// pagoId llega como texto libre en la URL -- sin este guard, un valor no
// UUID (p. ej. "undefined" por un bug de cliente) provoca un error de cast
// de Postgres sin capturar, que tumba TODO el proceso (no hay
// unhandledRejection global en este código) para TODOS los negocios, no
// solo el que hizo la request.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

app.post('/api/admin/pagos/:pagoId/confirmar-manual', requireAdminSeguro, async (req, res) => {
  if (!UUID_RE.test(req.params.pagoId)) return res.status(404).json({ error: 'Pago no encontrado' });
  try {
    const transicion = await confirmarPagoManual(req.negocioId, req.params.pagoId, req.usuarioId);
    if (!transicion) return res.status(409).json({ error: 'No se pudo confirmar: el pago no existe, no es de transferencia manual, o ya no está pendiente de revisión' });
    // Un humano autorizado es otra FUENTE de confirmación, no otro juego de
    // invariantes: el asiento pasó por la misma transición financiera, y la
    // derivación solo ocurre si ella lo confirmó.
    if (!transicion.ok) {
      return res.status(409).json({
        error: 'El pago quedó registrado pero requiere revisión antes de liberar el pedido',
        resultado: transicion.resultado, pagoId: req.params.pagoId,
      });
    }
    await derivarPedidoPorPagoAsentado({
      pagoId: transicion.pago.id, negocioId: req.negocioId, folio: transicion.folio });
    broadcastNegocio(req.negocioId, { tipo: 'pago_confirmado', pedidoId: transicion.folio, proveedor: 'transferencia' });
    autoemitirReciboSilencioso(req.negocioId, transicion.folio, 'pago_manual').catch(() => {});
    // Misma forma de respuesta de siempre -- la fila del pago --, mas el
    // veredicto de la transicion. El panel ya lee `estado` de aqui.
    res.json({ ...transicion.pago, transicion: transicion.resultado });
  } catch (e) {
    console.error('[POST /api/admin/pagos/:pagoId/confirmar-manual] Error:', e.message);
    res.status(500).json({ error: 'Error al confirmar el pago' });
  }
});

app.post('/api/admin/pagos/:pagoId/rechazar-manual', requireAdminSeguro, async (req, res) => {
  if (!UUID_RE.test(req.params.pagoId)) return res.status(404).json({ error: 'Pago no encontrado' });
  try {
    const { motivo } = req.body || {};
    const resultado = await rechazarPagoManual(req.negocioId, req.params.pagoId, motivo, req.usuarioId);
    if (!resultado) return res.status(409).json({ error: 'No se pudo rechazar: el pago no existe, no es de transferencia manual, o ya no está pendiente de revisión' });
    res.json(resultado);
  } catch (e) {
    console.error('[POST /api/admin/pagos/:pagoId/rechazar-manual] Error:', e.message);
    res.status(500).json({ error: 'Error al rechazar el pago' });
  }
});

// ─── Simulador del bot (Fase 4 -- centro de entrenamiento) ───────────────────
// Admin-only, nunca WhatsApp/voz real: usa exactamente la configuración real
// del negocio (menú, reglas_atencion, entrenamiento) a través de
// simularConAgente(), con el mismo prompt, herramientas y reglas que el agente
// nuevo de WhatsApp. Nunca registra pedidos, envía mensajes ni persiste nada.
// El sessionId siempre lo genera el
// servidor con el negocioId embebido y cada request re-valida que el
// sessionId pertenezca al negocio de la sesión -- un admin de otro negocio
// nunca puede leer ni limpiar la conversación de prueba de otro.
app.post('/api/admin/bot-simulador/sesion', requireAdminSeguro, (req, res) => {
  const sessionId = `sim-${req.negocioId}-${crearHashAleatorio()}`;
  res.json({ sessionId });
});

function crearHashAleatorio() {
  return createHash('sha256').update(`${Date.now()}-${Math.random()}`).digest('hex').slice(0, 16);
}

function sessionIdPerteneceANegocio(sessionId, negocioId) {
  return typeof sessionId === 'string' && sessionId.startsWith(`sim-${negocioId}-`);
}

app.post('/api/admin/bot-simulador/mensaje', requireAdminSeguro, async (req, res) => {
  const { sessionId, mensaje } = req.body || {};
  if (!mensaje || typeof mensaje !== 'string' || !mensaje.trim()) return res.status(400).json({ error: 'Se requiere mensaje' });
  if (!sessionIdPerteneceANegocio(sessionId, req.negocioId)) return res.status(400).json({ error: 'sessionId inválido para este negocio' });
  try {
    // Carga tardía: el adaptador del agente ya es un componente del canal y
    // no debe ampliar el grafo de imports del arranque completo del servidor.
    const [{ simularConAgente }, { llamarModeloDelAgente }] = await Promise.all([
      import('./mesero-agente/canalDelAgente.js'),
      import('./mesero-agente/modeloDelAgente.js'),
    ]);
    const resultado = await simularConAgente({
      sessionId, mensaje: mensaje.trim(), negocioId: req.negocioId,
      llamarModelo: llamarModeloDelAgente,
    });
    res.json(resultado);
  } catch (e) {
    console.error('[POST /api/admin/bot-simulador/mensaje] Error:', e.message);
    // Sin carta publicada el agente no conversa (tampoco con clientes): se le
    // dice al dueño qué falta, en vez de un «intenta de nuevo» que no sirve.
    if (/cat[aá]logo publicado para WhatsApp/i.test(String(e?.message || ''))) {
      return res.status(409).json({ error: 'Este negocio no tiene productos publicados para WhatsApp. '
        + 'Publícalos en Menú › Productos para WhatsApp; mientras tanto, el bot no le contesta a ningún cliente.' });
    }
    res.status(502).json({ error: 'El simulador no pudo generar una respuesta. Intenta de nuevo.' });
  }
});

app.delete('/api/admin/bot-simulador/:sessionId', requireAdminSeguro, async (req, res) => {
  if (!sessionIdPerteneceANegocio(req.params.sessionId, req.negocioId)) return res.status(400).json({ error: 'sessionId inválido para este negocio' });
  const { limpiarSimulacionDelAgente } = await import('./mesero-agente/canalDelAgente.js');
  limpiarSimulacionDelAgente(req.params.sessionId);
  res.json({ ok: true });
});

// ─── Aceptación de servicio de reparto vía token de un solo uso ────────────────
// Pública a propósito: el token en sí (aleatorio, de un solo uso, con
// vencimiento) es la credencial -- ver migración 033 y
// procesarAceptacionTokenRepartidor en whatsapp-meta.js. No usa
// requireRepartidor porque este enlace se abre directo desde WhatsApp, sin
// sesión previa del repartidor en el navegador.
// Hotfix oferta-repartidor: abrir el enlace YA NO acepta el pedido. El GET
// solo pinta la pantalla de revisión (recargable, multi-dispositivo, y a
// prueba de los bots de vista previa de WhatsApp que antes podían quemar el
// token con un GET); la aceptación real es el POST del botón. El backend
// sigue siendo la única fuente de verdad de la carrera (token de un solo
// uso + asignación atómica, sin cambios).
app.get('/api/repartidor/oferta/:token', async (req, res) => {
  try {
    res.json(await consultarOfertaRepartidor(req.params.token));
  } catch (e) {
    console.error('[Repartidor Oferta] Error consultando oferta:', e.message);
    res.status(500).json({ estado: 'error' });
  }
});

app.post('/api/repartidor/oferta/:token/aceptar', async (req, res) => {
  try {
    const resultado = await procesarAceptacionTokenRepartidor(req.params.token);
    if (resultado.ok) {
      // Re-consulta para devolver el detalle completo ya como asignado.
      return res.json(await consultarOfertaRepartidor(req.params.token));
    }
    // Perdió la carrera o el token ya no sirve: el estado REAL (quién ganó,
    // cancelado, expirado...) sale de la consulta, nunca de un genérico.
    const estadoReal = await consultarOfertaRepartidor(req.params.token);
    // Doble clic del GANADOR: su token ya está consumido pero el pedido es
    // suyo -- idempotente, jamás un error.
    if (estadoReal.estado === 'asignado_a_mi') return res.json(estadoReal);
    return res.status(409).json(estadoReal.estado === 'disponible' ? { estado: 'expirado' } : estadoReal);
  } catch (e) {
    console.error('[Repartidor Oferta] Error aceptando oferta:', e.message);
    res.status(500).json({ estado: 'error' });
  }
});

app.get('/repartidor/aceptar/:token', (req, res) => {
  res.send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Oferta de reparto · Xabor</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;background:#111;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}
.tarjeta{max-width:420px;width:100%}.emoji{font-size:56px;margin-bottom:16px}h1{font-size:1.3rem;margin:0 0 12px}p{color:#ccc;line-height:1.5;margin:6px 0}
.dato{display:flex;justify-content:space-between;gap:12px;background:#1c1c1c;border:1px solid #333;border-radius:10px;padding:10px 14px;margin:8px 0;text-align:left;font-size:0.95rem}
.dato span:first-child{color:#888}.dato span:last-child{font-weight:700;text-align:right}
button{background:#22c55e;color:#111;border:none;border-radius:12px;padding:14px 28px;font-size:1.05rem;font-weight:800;cursor:pointer;width:100%;margin-top:14px}
button:disabled{opacity:.5;cursor:wait}
.sec{background:#333;color:#fff;font-weight:600}
</style></head><body><div class="tarjeta" id="app"><div class="emoji">⏳</div><h1>Consultando oferta…</h1></div>
<script>
const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const token = location.pathname.split('/').pop();
function pantalla(emoji, titulo, cuerpo) { app.innerHTML = '<div class="emoji">'+emoji+'</div><h1>'+titulo+'</h1>'+cuerpo; }
function pintar(r) {
  if (r.estado === 'disponible') {
    const o = r.oferta || {};
    const hora = o.ofertadaAt ? new Date(o.ofertadaAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : null;
    pantalla('🛵', 'Pedido disponible',
      '<div class="dato"><span>Recoge en</span><span>'+esc(o.negocio)+'</span></div>'
      + '<div class="dato"><span>Entrega en</span><span>'+esc(o.entregaEn)+'</span></div>'
      + (o.pago ? '<div class="dato"><span>Pago por entrega</span><span>'+esc(o.pago)+'</span></div>' : '')
      + (hora ? '<div class="dato"><span>Ofertado a las</span><span>'+esc(hora)+'</span></div>' : '')
      + '<p>La asignación se confirma al primer repartidor que lo acepte.</p>'
      + '<button id="btn-aceptar">Aceptar pedido</button>');
    document.getElementById('btn-aceptar').onclick = aceptar;
  } else if (r.estado === 'asignado_a_mi') {
    const p = r.pedido || {};
    pantalla('✅', 'Pedido asignado a ti',
      (p.folio ? '<div class="dato"><span>Folio</span><span>'+esc(p.folio)+'</span></div>' : '')
      + (p.negocio ? '<div class="dato"><span>Recoge en</span><span>'+esc(p.negocio)+'</span></div>' : '')
      + (p.direccion ? '<div class="dato"><span>Dirección</span><span>'+esc(p.direccion)+'</span></div>' : '')
      + (p.nombreCliente ? '<div class="dato"><span>Cliente</span><span>'+esc(p.nombreCliente)+'</span></div>' : '')
      + (p.telefonoCliente ? '<div class="dato"><span>Teléfono</span><span>'+esc(p.telefonoCliente)+'</span></div>' : '')
      + (p.observaciones ? '<div class="dato"><span>Notas</span><span>'+esc(p.observaciones)+'</span></div>' : '')
      + (p.pago ? '<div class="dato"><span>Cobro</span><span>'+esc(p.pago)+'</span></div>' : '')
      + '<p>Consulta y gestiona tu entrega en el portal — también puedes entrar después en /repartidor.html con tu teléfono.</p>'
      + '<a href="/repartidor.html" style="display:block;background:#22c55e;color:#111;border-radius:12px;padding:14px;font-weight:800;text-decoration:none;margin-top:12px;">Ver mi entrega</a>');
  } else if (r.estado === 'cubierto_por_otro') {
    const nombre = r.repartidorAsignado && r.repartidorAsignado.nombre;
    pantalla('🤝', 'Este pedido ya fue cubierto',
      '<div class="dato sec"><span>' + (nombre ? 'Asignado a' : '') + '</span><span>'+esc(nombre || 'Asignado a otro repartidor')+'</span></div>'
      + '<p>Otro repartidor confirmó la entrega antes. Gracias por tu disponibilidad.</p>');
  } else if (r.estado === 'cancelado') {
    pantalla('🚫', 'Pedido cancelado', '<p>Este pedido fue cancelado y ya no requiere repartidor.</p>');
  } else if (r.estado === 'expirado') {
    pantalla('⌛', 'Oferta vencida', '<p>La oferta ya venció.</p>');
  } else if (r.estado === 'completado') {
    pantalla('📦', 'Pedido completado', '<p>Este pedido ya fue completado.</p>');
  } else if (r.estado === 'invalido') {
    pantalla('⚠️', 'Enlace no válido', '<p>Este enlace no es válido. Si crees que es un error, contacta al negocio.</p>');
  } else {
    pantalla('❌', 'Error temporal', '<p>Ocurrió un error del servidor. Intenta de nuevo.</p><button onclick="cargar()">Reintentar</button>');
  }
}
async function cargar() {
  try {
    const r = await fetch('/api/repartidor/oferta/' + encodeURIComponent(token));
    pintar(await r.json());
  } catch { pintar({ estado: 'error' }); }
}
async function aceptar() {
  const btn = document.getElementById('btn-aceptar');
  btn.disabled = true; btn.textContent = 'Confirmando…';
  try {
    const r = await fetch('/api/repartidor/oferta/' + encodeURIComponent(token) + '/aceptar', { method: 'POST' });
    pintar(await r.json());
  } catch { pintar({ estado: 'error' }); }
}
cargar();
</script></body></html>`);
});

// ─── Repartidores ─────────────────────────────────────────────────────────────
// Registro público (el repartidor accede al link y llena nombre+teléfono)
// Registro con NEGOCIO obligatorio (causa raíz de la regresión del portal:
// el alta pública sin negocio creaba repartidores con negocio_id NULL que
// el refactor P0 bloquea con 403 en todos los endpoints). El negocio llega
// por slug en el enlace que el propio negocio comparte
// (/repartidor.html?negocio=<slug>); sin slug válido no hay alta.
//
// El portal solo existe para un negocio ACTIVO que tenga encendido el módulo
// «repartidores» (Superadmin → Negocios → Módulos). Se revisa en el alta, en
// el login y en cada ruta con token: apagar el módulo cierra también las
// sesiones que ya estaban abiertas. Las ofertas de la red de repartidores
// (/api/repartidor/oferta/:token) usan su propio token y no pasan por aquí.
async function portalRepartidorAbierto(negocioId) {
  if (!negocioId) return false;
  const [activo, conModulo] = await Promise.all([
    negocioEstaActivo(negocioId),
    moduloHabilitado(negocioId, 'repartidores'),
  ]);
  return activo && conModulo;
}
const PORTAL_REPARTIDOR_CERRADO = {
  error: 'El portal de repartidores no está activo para este negocio',
  code: 'PORTAL_REPARTIDOR_CERRADO',
};

app.post('/api/repartidor/registro',
  rateLimitMiddleware(req => `rep-reg:${req.ip}`, 5, 10 * 60 * 1000),
  async (req, res) => {
  const { nombre, telefono, negocioSlug } = req.body;
  if (!nombre || !telefono) return res.status(400).json({ error: 'nombre y telefono requeridos' });
  const negocioId = typeof negocioSlug === 'string' && negocioSlug.trim()
    ? await obtenerNegocioIdPorSlug(negocioSlug.trim().toLowerCase()) : null;
  if (!negocioId) {
    return res.status(400).json({ error: 'Falta el negocio. Pide a tu negocio el enlace de registro (incluye ?negocio=...).' });
  }
  if (!await portalRepartidorAbierto(negocioId)) return res.status(403).json(PORTAL_REPARTIDOR_CERRADO);
  // El alta reutiliza la fila si el teléfono ya existe (ON CONFLICT): antes de
  // escribir, el negocio de ESA fila también debe tener el portal abierto.
  const previo = await obtenerRepartidorPorTelefono(telefono.trim());
  if (previo && previo.negocio_id !== negocioId && !await portalRepartidorAbierto(previo.negocio_id)) {
    return res.status(403).json(PORTAL_REPARTIDOR_CERRADO);
  }
  const rep = await registrarRepartidor(nombre.trim(), telefono.trim(), negocioId);
  if (!rep) return res.status(500).json({ error: 'Error al registrar' });
  res.json({ ok: true, token: rep.token, nombre: rep.nombre });
});

// Login por teléfono — devuelve token
// Rate limit: el login por teléfono es la credencial más débil del sistema
// (pendiente documentado: código de verificación por WhatsApp) -- al menos
// no debe permitir enumerar/adivinar números en ráfaga.
app.post('/api/repartidor/login',
  rateLimitMiddleware(req => `rep-login:${req.ip}`, 10, 10 * 60 * 1000),
  async (req, res) => {
  const { telefono } = req.body;
  if (!telefono) return res.status(400).json({ error: 'telefono requerido' });
  const rep = await obtenerRepartidorPorTelefono(telefono.trim());
  if (!rep) return res.status(404).json({ error: 'No registrado' });
  if (!await portalRepartidorAbierto(rep.negocio_id)) return res.status(403).json(PORTAL_REPARTIDOR_CERRADO);
  const negocioNombre = rep.negocio_id ? await obtenerNombreNegocio(rep.negocio_id) : null;
  res.json({ ok: true, token: rep.token, nombre: rep.nombre, negocio: negocioNombre });
});

// Middleware para rutas de repartidor
async function requireRepartidor(req, res, next) {
  const token = req.headers['x-rep-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'token requerido' });
  const rep = await obtenerRepartidorPorToken(token);
  if (!rep) return res.status(401).json({ error: 'token inválido' });
  if (!await portalRepartidorAbierto(rep.negocio_id)) return res.status(403).json(PORTAL_REPARTIDOR_CERRADO);
  req.repartidor = rep;
  next();
}

// Pedidos disponibles para tomar
// negocioId sale del propio repartidor autenticado (Auditoría P0, Categoría
// A) -- nunca de un valor enviado aparte. Sin negocio_id resuelto en el
// repartidor, no se listan pedidos disponibles (fail closed).
app.get('/api/repartidor/pedidos', requireRepartidor, async (req, res) => {
  if (!req.repartidor.negocio_id) return res.status(403).json({ error: 'Repartidor sin negocio resuelto' });
  const [disponibles, misPedidos] = await Promise.all([
    obtenerPedidosParaRepartidor(req.repartidor.negocio_id),
    obtenerPedidosAsignadosARepartidor(req.repartidor.id)
  ]);
  const mapear = p => ({
    folio: p.folio,
    estado: p.estado,
    cliente: p.datos?.cliente?.nombre,
    telefono: p.datos?.cliente?.telefono,
    calle: p.datos?.cliente?.calle,
    colonia: p.datos?.cliente?.colonia,
    entre_calles: p.datos?.cliente?.entre_calles,
    direccion: [p.datos?.cliente?.direccion || null, p.datos?.cliente?.calle, p.datos?.cliente?.colonia,
      p.datos?.cliente?.referencias ? `Referencias: ${p.datos.cliente.referencias}` : null].filter(Boolean).join(', '),
    total: p.datos?.total,
    items: p.datos?.items?.length
  });
  res.json({ disponibles: disponibles.map(mapear), misPedidos: misPedidos.map(mapear) });
});

// Aceptar pedido (atómico — solo uno lo puede tomar)
// negocioId (Incidente P0): requireRepartidor autentica por token individual
// del repartidor, no por sesión de negocio, pero el pedido en sí ya trae
// pedido.negocioId (resuelto por registrarPedido) -- se usa ese para aislar
// el broadcast en vez de mandarlo global. Si no se puede resolver (pedido
// ya no está en memoria), se omite el broadcast en vez de mandarlo global.
app.post('/api/repartidor/pedido/:folio/aceptar', requireRepartidor, async (req, res) => {
  const { folio } = req.params;
  if (!req.repartidor.negocio_id) return res.status(403).json({ error: 'Repartidor sin negocio resuelto' });
  const asignado = await asignarRepartidor(folio, req.repartidor.id, req.repartidor.nombre, req.repartidor.negocio_id);
  if (!asignado) return res.status(409).json({ error: 'Este pedido ya fue tomado por otro repartidor' });
  const pedido = obtenerPedidoPorId(folio, req.repartidor.negocio_id);
  if (pedido?.negocioId) {
    broadcastNegocio(pedido.negocioId, { tipo: 'repartidor_asignado', folio, repartidor: req.repartidor.nombre });
  } else {
    console.warn(`[Repartidor] repartidor_asignado: no se pudo resolver negocioId para ${folio} — broadcast omitido`);
  }
  console.log(`[Repartidor] ${req.repartidor.nombre} tomó el pedido ${folio}`);

  // WA "en camino" al cliente — Fase A: credenciales propias del negocio
  // del repartidor, nunca caché global.
  try {
    const tel = pedido?.cliente?.telefono;
    if (tel && tel !== '—' && !tel.startsWith('rappi-')) {
      const nombre = pedido?.cliente?.nombre?.split(' ')[0] || 'cliente';
      const credenciales = await obtenerCredencialesWhatsappNegocio(req.repartidor.negocio_id);
      if (credenciales) {
        await enviarMensaje(tel,
          `¡Hola ${nombre}! 🛵 Tu pedido *${folio}* ya está en camino. ` +
          `Lo lleva ${req.repartidor.nombre}. ¡Llegará en breve!`,
          credenciales
        );
      }
    }
  } catch (e) {
    console.error('[Repartidor] Error enviando WA en camino:', e.message);
  }

  res.json({ ok: true, folio });
});

// Repartidor marca pedido como entregado desde su celular
// negocioId (Auditoría P0, Categoría B): repartidores.negocio_id ya se
// puebla al registrar (incidente P0 principal), así que este endpoint
// pasó de actualizarEstadoPedidoLegacySinNegocio (sin verificar dueño) a
// la función segura actualizarEstadoPedido, que rechaza un folio de otro
// negocio exactamente igual que uno inexistente. Sin negocio_id resuelto
// en el repartidor (registro público sin sesión, caso residual), se
// falla cerrado en vez de usar la función insegura.
app.post('/api/repartidor/pedido/:folio/entregado', requireRepartidor, async (req, res) => {
  const { folio } = req.params;
  if (!req.repartidor.negocio_id) return res.status(403).json({ error: 'Repartidor sin negocio resuelto' });
  // Transición terminal ATÓMICA en DB (dueño + no terminal en el mismo
  // UPDATE) -- la memoria del OrderManager se sincroniza después y el
  // broadcast al panel sale igual aunque el proceso se haya reiniciado.
  const datosEntregado = await marcarEntregadoRepartidor(folio, req.repartidor.negocio_id, req.repartidor.id);
  if (!datosEntregado) {
    const { rows: [row] } = await pool.query(
      `SELECT estado, datos->>'repartidor_id' AS rid FROM pedidos_activos WHERE folio = $1 AND negocio_id = $2`,
      [folio, req.repartidor.negocio_id]
    );
    if (!row) return res.status(404).json({ error: 'Pedido no encontrado' });
    if (String(row.rid) !== String(req.repartidor.id)) return res.status(403).json({ error: 'Este pedido está asignado a otro repartidor' });
    if (row.estado === 'cancelado') return res.status(409).json({ error: 'El pedido fue cancelado por el negocio' });
    if (row.estado === 'entregado') return res.json({ ok: true, ya: true });
    return res.status(409).json({ error: 'El pedido no se pudo marcar entregado' });
  }
  // El invariante de tienda_online (PAGO_PENDIENTE) es inalcanzable aquí — un
  // pedido sin pagar jamás se ofrece a repartidores — pero si llegara a
  // lanzarse, la fila durable ya quedó entregada arriba: se degrada al
  // fallback en vez de tirar la ruta.
  let pedido;
  try {
    const {obtenerPedidoPorId}=await import('./orders/orderManager.js');
    const vivo=obtenerPedidoPorId(folio,req.repartidor.negocio_id);
    if(vivo){vivo.entrega_estado=datosEntregado.entrega_estado;vivo.entrega_recibida_at=datosEntregado.entrega_recibida_at;}
    pedido = actualizarEstadoPedido(folio, 'entregado', req.repartidor.negocio_id) || { ...datosEntregado, id: folio };
  } catch (e) {
    if (e.codigo !== 'PAGO_PENDIENTE') throw e;
    pedido = { ...datosEntregado, id: folio };
  }
  // Solo al panel del negocio del repartidor. Hasta el 27-sep-2026 salía
  // además una copia por el broadcast() global: el folio entregado llegaba a
  // los paneles de todos los negocios, a Superadmin, a los Edge y a las
  // conexiones de /ws/print-agent sin autenticar.
  broadcastNegocio(req.repartidor.negocio_id, { tipo: 'actualizar_estado', id: folio, estado: 'entregado' });
  console.log(`[Repartidor] ${req.repartidor.nombre} marcó ${folio} como entregado`);

  // WA confirmación de entrega al cliente — Fase A: credenciales propias
  // del negocio del repartidor, nunca caché global.
  try {
    const tel = pedido?.cliente?.telefono;
    if (tel && tel !== '—' && !tel.startsWith('rappi-')) {
      const nombre = pedido?.cliente?.nombre?.split(' ')[0] || 'cliente';
      const credenciales = await obtenerCredencialesWhatsappNegocio(req.repartidor.negocio_id);
      if (credenciales) {
        await enviarMensaje(tel,
          `¡Listo ${nombre}! ✅ Tu pedido *${folio}* fue entregado. ` +
          `¡Gracias por tu preferencia! Esperamos verte pronto. 🙏`,
          credenciales
        );
      }
    }
  } catch (e) {
    console.error('[Repartidor] Error enviando WA entregado:', e.message);
  }

  res.json({ ok: true });
});

// Guardar push subscription del repartidor -- negocioId sale del propio
// repartidor autenticado (req.repartidor.negocio_id), nunca del body.
app.post('/api/repartidor/push/subscribe', requireRepartidor, async (req, res) => {
  const { subscription } = req.body;
  if (!subscription) return res.status(400).json({ error: 'subscription requerida' });
  if (!req.repartidor.negocio_id) return res.status(403).json({ error: 'Repartidor sin negocio resuelto' });
  await guardarPushRepartidor(req.repartidor.id, subscription, req.repartidor.negocio_id);
  res.json({ ok: true });
});

// ─── Portal operativo del repartidor (restauración) ─────────────────────────
// Todas estas rutas derivan repartidor y negocio del TOKEN autenticado
// (req.repartidor) -- jamás de ids del navegador.
app.get('/api/repartidor/me', requireRepartidor, async (req, res) => {
  const negocio = req.repartidor.negocio_id ? await obtenerNombreNegocio(req.repartidor.negocio_id) : null;
  res.json({
    nombre: req.repartidor.nombre,
    negocio,
    estado: req.repartidor.estado || (req.repartidor.activo ? 'disponible' : 'suspendido'),
  });
});

// Pedido(s) actual(es) con el detalle COMPLETO -- solo del repartidor
// asignado (política de privacidad: la dirección completa y el teléfono
// del cliente existen únicamente aquí y solo mientras la entrega está viva).
app.get('/api/repartidor/pedido-actual', requireRepartidor, async (req, res) => {
  if (!req.repartidor.negocio_id) return res.status(403).json({ error: 'Repartidor sin negocio resuelto' });
  const filas = await obtenerPedidosAsignadosARepartidor(req.repartidor.id);
  const propios = filas.filter(f => true); // ya filtradas por repartidor_id
  const cfg = await obtenerConfiguracion(req.repartidor.negocio_id);
  const negocioNombre = await obtenerNombreNegocio(req.repartidor.negocio_id);
  res.json({
    negocio: { nombre: negocioNombre, direccion: cfg?.direccion || null },
    pedidos: propios.map(f => {
      const d = f.datos || {};
      const c = d.cliente || {};
      const tel = c.telefono && c.telefono !== '—' && !String(c.telefono).startsWith('rappi-') ? c.telefono : null;
      return {
        folio: f.folio,
        estado: f.estado,
        entregaEstado: d.entrega_estado || 'asignado',
        creadoAt: f.created_at,
        cliente: c.nombre || null,
        telefono: tel,
        calle: c.calle || null,
        colonia: c.colonia || null,
        entreCalles: c.entre_calles || null,
        referencia: c.referencia || c.referencias || null,
        lat: (typeof c.lat === 'number' ? c.lat : null),
        lng: (typeof c.lng === 'number' ? c.lng : null),
        total: d.total,
        costoEnvio: d.costo_envio || 0,
        // En dólares, el repartidor necesita saber con cuánto paga y el cambio.
        formaPago: textoCobroEnDolares(d) || d.forma_pago || null,
        pagoConfirmado: d.pago_confirmado === true || d.pago_confirmado === 'true',
        notas: d.notas || null,
        items: Array.isArray(d.items) ? d.items.length : 0,
      };
    }),
  });
});

// Historial "Mis entregas": terminales propios, paginado, con campos
// reducidos por privacidad (sin teléfono ni calle/número/referencias).
app.get('/api/repartidor/entregas', requireRepartidor, async (req, res) => {
  if (!req.repartidor.negocio_id) return res.status(403).json({ error: 'Repartidor sin negocio resuelto' });
  const { rango, estado, pagina } = req.query;
  const r = await obtenerEntregasRepartidor(req.repartidor.id, req.repartidor.negocio_id, {
    rango: ['hoy', '7d', '30d'].includes(rango) ? rango : '7d',
    filtroEstado: ['entregados', 'cancelados', 'todos'].includes(estado) ? estado : 'todos',
    pagina: pagina,
  });
  res.json({
    total: r.total,
    entregas: r.entregas.map(e => ({
      folio: e.folio,
      estado: e.estado,
      colonia: e.colonia || null,
      total: e.total,
      creadoAt: e.created_at,
      aceptadoAt: e.hora_aceptacion || null,
      entregadoAt: e.entregado_at || null,
      cancelacionMotivo: e.cancelacion_motivo || null,
    })),
  });
});

// Sub-estados de la entrega (recogido / en_camino): validados en DB con
// dueño + no terminal, idempotentes, y anunciados al panel del negocio.
async function marcarSubEstadoEntrega(req, res, nuevo) {
  if (!req.repartidor.negocio_id) return res.status(403).json({ error: 'Repartidor sin negocio resuelto' });
  const r = await marcarEstadoEntrega(req.params.folio, req.repartidor.negocio_id, req.repartidor.id, nuevo);
  if (!r.ok) {
    return res.status(r.motivo === 'no_elegible' ? 409 : 400).json({ error: 'No se pudo actualizar la entrega (verifica que el pedido siga activo y asignado a ti)' });
  }
  broadcastNegocio(req.repartidor.negocio_id, { tipo: 'entrega_estado', folio: req.params.folio, entregaEstado: nuevo, repartidor: req.repartidor.nombre });
  res.json({ ok: true, entregaEstado: nuevo });
}
app.post('/api/repartidor/pedido/:folio/recogido', requireRepartidor, (req, res) => marcarSubEstadoEntrega(req, res, 'recogido'));
app.post('/api/repartidor/pedido/:folio/en-camino', requireRepartidor, (req, res) => marcarSubEstadoEntrega(req, res, 'en_camino'));

// Incidencia operativa: se registra en el pedido (auditoría) y se avisa a
// la Central del negocio y a Superadmin. Jamás cambia estados ni reasigna.
app.post('/api/repartidor/pedido/:folio/incidencia', requireRepartidor, async (req, res) => {
  if (!req.repartidor.negocio_id) return res.status(403).json({ error: 'Repartidor sin negocio resuelto' });
  const { tipo, detalle } = req.body || {};
  if (!TIPOS_INCIDENCIA.includes(tipo)) return res.status(400).json({ error: 'Tipo de incidencia inválido', tipos: TIPOS_INCIDENCIA });
  const r = await registrarIncidenciaEntrega(req.params.folio, req.repartidor.negocio_id, req.repartidor.id, tipo, detalle);
  if (!r.ok) return res.status(409).json({ error: 'No se pudo registrar la incidencia (el pedido debe estar asignado a ti)' });
  broadcastNegocio(req.repartidor.negocio_id, { tipo: 'repartidor_incidencia', folio: req.params.folio, tipoIncidencia: tipo, repartidor: req.repartidor.nombre }, { soloAdmin: true });
  try { broadcastSuperadmin({ tipo: 'repartidor_incidencia', folio: req.params.folio, negocioId: req.repartidor.negocio_id, tipoIncidencia: tipo }); } catch {}
  console.log(`[Repartidor] Incidencia '${tipo}' en ${req.params.folio} por ${req.repartidor.nombre}`);
  res.json({ ok: true });
});

// Lista de repartidores (admin)
app.get('/api/admin/repartidores', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  res.json(await obtenerRepartidores(req.negocioId));
});

// Actividad de repartidores por período — hoy / ayer / antier / semana
// negocioId OBLIGATORIO — falla cerrado (Auditoría P0, Categoría A). Antes
// consultaba pedidos_activos sin filtrar por negocio en absoluto -- fuga
// confirmada (cualquier sesión veía folios, clientes, direcciones y
// montos reales de todos los negocios). Payload recortado: el frontend
// (panel/index.html) nunca lee el teléfono en esta vista, así que se deja
// de mandar.
app.get('/api/admin/repartidores/estado', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  if (typeof req.negocioId !== 'string' || !req.negocioId.trim()) {
    return res.status(403).json({ error: 'Sesión inválida — no se pudo determinar el negocio' });
  }
  if (!(await negocioEstaActivo(req.negocioId))) {
    return res.status(403).json({ error: 'Negocio suspendido o inactivo' });
  }
  try {
    const periodo = req.query.periodo || 'hoy'; // hoy | ayer | antier | semana
    const tz = await zonaHorariaNegocio(req.negocioId);
    let whereDate;
    // created_at es TIMESTAMP WITHOUT TIME ZONE almacenado en UTC.
    // Conversión correcta: marcar como UTC primero, luego convertir a Matamoros.
    const dateExpr = `(created_at AT TIME ZONE 'UTC' AT TIME ZONE '${tz}')::date`;
    const hoyMx    = `(NOW() AT TIME ZONE '${tz}')::date`;
    if (periodo === 'hoy')    whereDate = `${dateExpr} = ${hoyMx}`;
    else if (periodo === 'ayer')   whereDate = `${dateExpr} = ${hoyMx} - 1`;
    else if (periodo === 'antier') whereDate = `${dateExpr} = ${hoyMx} - 2`;
    else                           whereDate = `${dateExpr} >= ${hoyMx} - 6`;

    const { rows: pedidos } = await pool.query(`
      SELECT folio, estado, datos, created_at,
             (datos->>'repartidor_id')::int AS repartidor_id,
             datos->>'repartidor_nombre' AS repartidor_nombre
      FROM pedidos_activos
      WHERE ${whereDate}
        AND datos->>'modalidad' ILIKE '%domicilio%'
        AND (datos->>'canal') IS DISTINCT FROM 'rappi'
        AND negocio_id = $1
      ORDER BY created_at DESC
    `, [req.negocioId]);

    // Agrupar por repartidor (o "sin_asignar" si no tiene)
    const porRep = {};
    pedidos.forEach(p => {
      const id = p.repartidor_id || 'sin_asignar';
      const nombre = p.repartidor_nombre || 'Sin repartidor asignado';
      if (!porRep[id]) porRep[id] = { id, nombre, pedidos: [] };
      porRep[id].pedidos.push({
        folio: p.folio,
        estado: p.estado,
        cliente: p.datos?.cliente?.nombre,
        calle: p.datos?.cliente?.calle,
        colonia: p.datos?.cliente?.colonia,
        entre_calles: p.datos?.cliente?.entre_calles,
        direccion: [p.datos?.cliente?.direccion || null, p.datos?.cliente?.calle, p.datos?.cliente?.colonia,
          p.datos?.cliente?.referencias ? `Referencias: ${p.datos.cliente.referencias}` : null].filter(Boolean).join(', '),
        total: p.datos?.total,
        hora: new Date(p.created_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: tz })
      });
    });

    // Repartidores con pedidos primero, sin asignar al final
    const resultado = Object.values(porRep).sort((a, b) =>
      a.id === 'sin_asignar' ? 1 : b.id === 'sin_asignar' ? -1 : 0
    );
    res.json(resultado);
  } catch (e) {
    console.error('[repartidores/estado]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Cambia disponible/pausado/suspendido/baja — reusa la MISMA función que la
// ruta de Superadmin (cambiarEstadoRepartidor), pasando siempre el
// negocioId de la sesión del propio admin. Nunca puede tocar un repartidor
// de otro negocio (el WHERE de la función lo garantiza). "Baja" es un
// estado, no un DELETE — el historial nunca se pierde. Distinto del
// endpoint DELETE de abajo, que sigue siendo el hard-delete legado y no se
// reutiliza para esto.
app.patch('/api/admin/repartidores/:id/estado', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { estado } = req.body || {};
  if (!ESTADOS_REPARTIDOR_VALIDOS.includes(estado)) {
    return res.status(400).json({ error: 'Estado inválido' });
  }
  const actualizado = await cambiarEstadoRepartidor(req.params.id, estado, { negocioId: req.negocioId });
  if (!actualizado) return res.status(404).json({ error: 'Repartidor no encontrado en este negocio' });
  // Fase C: mismo evento que la ruta de Superadmin -- payload mínimo.
  try {
    broadcastSuperadmin({ tipo: 'red_repartidores_estado_cambiado', repartidorId: actualizado.id, negocioId: req.negocioId, estado: actualizado.estado });
    broadcastNegocio(req.negocioId, { tipo: 'red_repartidores_estado_cambiado', repartidorId: actualizado.id, estado: actualizado.estado }, { soloAdmin: true });
  } catch (e) {
    console.error('[WS] Error emitiendo red_repartidores_estado_cambiado:', e.message);
  }
  res.json(actualizado);
});

app.delete('/api/admin/repartidores/:id', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const ok = await eliminarRepartidor(req.params.id, req.negocioId);
  if (!ok) return res.status(404).json({ error: 'Repartidor no encontrado en este negocio' });
  res.json({ ok: true });
});

// Candidatos a repartidor — mensajes con "repartidor" en las últimas 72h
app.get('/api/admin/repartidores/candidatos', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  try {
    const rows = await obtenerCandidatosRepartidor(req.negocioId);
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ─── Red de Repartidores — Fase D: Métricas y ranking (negocio-admin) ──────
// negocioId SIEMPRE viene de req.negocioId (sesión) -- nunca de
// req.query.negocioId, aunque el cliente lo mande. Esto es lo que garantiza
// que un negocio-admin jamás vea agregados de otro negocio, sin importar lo
// que envíe el navegador. requireAdminSeguro ya bloquea a staff (403).
app.get('/api/admin/repartidores/metricas', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const resultado = await obtenerMetricasRedRepartidores({
    negocioId: req.negocioId,
    ciudad: req.query.ciudad || null,
    zona: req.query.zona || null,
    repartidorId: req.query.repartidorId || null,
    desde: req.query.desde || null,
    hasta: req.query.hasta || null,
  });
  if (!resultado) return res.status(500).json({ error: 'Error calculando métricas' });
  res.json(resultado);
});

app.get('/api/admin/repartidores/ranking', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const resultado = await obtenerRankingRepartidores({
    negocioId: req.negocioId,
    ciudad: req.query.ciudad || null,
    zona: req.query.zona || null,
    desde: req.query.desde || null,
    hasta: req.query.hasta || null,
  });
  res.json(resultado);
});

app.get('/api/admin/repartidores/ranking/exportar.csv', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { rankingElegible, muestraInsuficiente, suspendidosOBaja } = await obtenerRankingRepartidores({
    negocioId: req.negocioId,
    ciudad: req.query.ciudad || null,
    zona: req.query.zona || null,
    desde: req.query.desde || null,
    hasta: req.query.hasta || null,
  });
  const todas = [...rankingElegible, ...muestraInsuficiente, ...suspendidosOBaja];
  const columnas = [
    { titulo: 'Repartidor', valor: (f) => f.nombre },
    { titulo: 'Ciudad', valor: (f) => f.ciudad || '' },
    { titulo: 'Zona', valor: (f) => f.zona || '' },
    { titulo: 'Estado', valor: (f) => f.estadoRepartidor },
    { titulo: 'Ofrecidos', valor: (f) => f.serviciosOfrecidos },
    { titulo: 'Aceptados', valor: (f) => f.serviciosAceptados },
    { titulo: 'Entregados', valor: (f) => f.serviciosEntregados },
    { titulo: 'Rechazados', valor: (f) => f.serviciosRechazados === null ? 'No disponible' : f.serviciosRechazados },
    { titulo: 'Ignorados', valor: (f) => f.serviciosIgnorados },
    { titulo: 'TasaAceptacion', valor: (f) => f.tasaAceptacion == null ? '' : (f.tasaAceptacion * 100).toFixed(1) + '%' },
    { titulo: 'TasaFinalizacion', valor: (f) => f.tasaFinalizacion == null ? '' : (f.tasaFinalizacion * 100).toFixed(1) + '%' },
    { titulo: 'TiempoPromedioAceptacionSeg', valor: (f) => f.tiempoPromedioAceptacionSeg == null ? '' : Math.round(f.tiempoPromedioAceptacionSeg) },
    { titulo: 'UltimaActividad', valor: (f) => f.ultimaActividad || '' },
    { titulo: 'PosibleDuplicado', valor: (f) => f.posibleDuplicado ? 'sí' : 'no' },
  ];
  const csv = filasARegistrosCSV(todas, columnas);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ranking-repartidores.csv"');
  res.send('﻿' + csv);
});

// DEBUG TEMPORAL — diagnóstico de un pedido en pedidos_activos
// negocioId OBLIGATORIO (Auditoría P0, Categoría B): mismo criterio que
// las demás rutas por folio — un folio de otro negocio responde 404.
app.get('/api/admin/debug/pedido/:folio', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  const { rows } = await pool.query(`
    SELECT folio, estado, created_at,
           datos->>'modalidad' AS modalidad,
           datos->>'repartidor_id' AS repartidor_id,
           datos->>'repartidor_nombre' AS repartidor_nombre,
           DATE(created_at AT TIME ZONE $3) AS fecha_mx,
           (NOW() AT TIME ZONE $3)::date AS hoy_mx
    FROM pedidos_activos WHERE folio = $1 AND negocio_id = $2
  `, [req.params.folio, req.negocioId, await zonaHorariaNegocio(req.negocioId)])
    .catch(e => ({ rows: [], error: e.message }));
  if (!rows[0]) return res.status(404).json({ error: 'no encontrado' });
  res.json(rows[0]);
});

// Estas dos tareas operan sobre el sistema, no sobre el negocio de la sesión.
// Un administrador de negocio no puede dispararlas para terceros.
// El reporte de las 22:01 se retiró (asistente del restaurante, Fase 3): la
// ruta queda para superadmin y responde 410, sin mandar nada.
app.post('/api/admin/reporte-diario/enviar', requireSuperadmin, (req, res) => {
  res.status(410).json({ error: 'El reporte diario de las 22:01 se retiró. Cada sucursal enciende su resumen en Configuración › Asistente.' });
});

// Endpoint — forzar enriquecimiento de perfiles manualmente
app.post('/api/admin/memory/enriquecer', requireSuperadmin, async (req, res) => {
  const n = await enriquecerTodosLosPerfiles();
  res.json({ ok: true, perfiles_actualizados: n });
});

// ─── Clientes CRM ─────────────────────────────────────────────────────────────
// negocio_id OBLIGATORIO en todas las rutas de este bloque (Incidente P0) —
// antes consultaban clientes/perfiles_clientes/eventos sin filtrar, fuga
// confirmada en producción. Compatibilidad NULL limitada a Nonna Maye, mismo
// criterio que database.js (los 2 clientes con negocio_id NULL).
app.get('/api/admin/clientes', requireAdminSeguro, async (req, res) => {
  try {
    const nonnaMayeId = await obtenerNegocioIdPorSlug('nonna-maye');
    const incluirNull = !!nonnaMayeId && req.negocioId === nonnaMayeId;
    const { rows } = await pool.query(`
      SELECT
        c.telefono, c.nombre, c.ultima_visita,
        p.pedidos_total, p.ticket_promedio, p.total_gastado,
        p.ultimo_pedido_hace_dias, p.dia_favorito, p.hora_favorita,
        p.modalidad_favorita, p.pago_favorito, p.productos_favoritos,
        p.segmento, p.score_abandono, p.dias_entre_compras_prom
      FROM clientes c
      LEFT JOIN perfiles_clientes p ON p.telefono = c.telefono
      WHERE c.telefono != '—'
        AND NOT COALESCE(c.es_interno, FALSE)
        AND (c.negocio_id = $1 OR ($2::boolean AND c.negocio_id IS NULL))
      ORDER BY COALESCE(p.total_gastado, 0) DESC
      LIMIT 500
    `, [req.negocioId, incluirNull]);
    res.json(rows);
  } catch (e) {
    console.error('[clientes]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Marcar/desmarcar cliente como interno (excluye de lista, stats y campañas)
app.patch('/api/admin/clientes/:telefono/interno', requireAdminSeguro, async (req, res) => {
  try {
    const { es_interno } = req.body;
    const ok = await toggleClienteInterno(req.params.telefono, !!es_interno, req.negocioId);
    if (!ok) return res.status(404).json({ error: 'Cliente no encontrado en este negocio' });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Resumen de segmentos para el tab Clientes
app.get('/api/admin/clientes/segmentos', requireAdminSeguro, async (req, res) => {
  try {
    const nonnaMayeId = await obtenerNegocioIdPorSlug('nonna-maye');
    const incluirNull = !!nonnaMayeId && req.negocioId === nonnaMayeId;
    const { rows } = await pool.query(`
      SELECT segmento, COUNT(*) AS total
      FROM perfiles_clientes
      WHERE negocio_id = $1 OR ($2::boolean AND negocio_id IS NULL)
      GROUP BY segmento
      ORDER BY total DESC
    `, [req.negocioId, incluirNull]);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Oportunidades pendientes (conversaciones con intención sin pedido)
app.get('/api/admin/clientes/oportunidades', requireAdminSeguro, async (req, res) => {
  try {
    const rows = await obtenerOportunidadesPendientes(req.negocioId);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Métricas de conversión: chats totales vs pedidos
app.get('/api/admin/clientes/conversion', requireAdminSeguro, async (req, res) => {
  try {
    const nonnaMayeId = await obtenerNegocioIdPorSlug('nonna-maye');
    const incluirNull = !!nonnaMayeId && req.negocioId === nonnaMayeId;
    const { rows: [conv] } = await pool.query(`
      SELECT
        COUNT(DISTINCT sesion_id) FILTER (WHERE tipo_evento = 'mensaje_recibido') AS chats_unicos,
        COUNT(DISTINCT sesion_id) FILTER (WHERE tipo_evento = 'pedido_confirmado') AS chats_con_pedido,
        COUNT(*) FILTER (WHERE tipo_evento = 'menu_solicitado') AS menus_enviados,
        COUNT(*) FILTER (WHERE tipo_evento = 'pedido_iniciado') AS pedidos_iniciados,
        COUNT(*) FILTER (WHERE tipo_evento = 'pedido_confirmado') AS pedidos_confirmados
      FROM eventos
      WHERE ocurrido_at > NOW() - INTERVAL '30 days'
        AND (negocio_id = $1 OR ($2::boolean AND negocio_id IS NULL))
    `, [req.negocioId, incluirNull]);
    const chats = parseInt(conv.chats_unicos || 0);
    const conPedido = parseInt(conv.chats_con_pedido || 0);
    res.json({
      chats_unicos: chats,
      chats_con_pedido: conPedido,
      tasa_conversion: chats > 0 ? Math.round((conPedido / chats) * 100) : 0,
      menus_enviados: parseInt(conv.menus_enviados || 0),
      pedidos_iniciados: parseInt(conv.pedidos_iniciados || 0),
      pedidos_confirmados: parseInt(conv.pedidos_confirmados || 0)
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── Clientes v2: el CRM del negocio sobre clientes_negocio ─────────────────
// La fuente de verdad es clientes_negocio (una persona por negocio +
// teléfono) y las métricas se calculan por negocio desde pedidos_activos.
// El endpoint viejo de arriba (/api/admin/clientes, sobre `clientes` +
// perfiles_clientes) sigue intacto mientras el panel migra. Solo admin; el
// negocio sale de la sesión; un id se busca siempre junto con el negocio.
import { listarClientesCrm, resumenClientesCrm, fichaClienteCrm, cerrarSesionesClienteCrm } from './services/clientesCrm.js';
const esUuidCrm = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

app.get('/api/admin/clientes/v2', requireAdminSeguro, async (req, res) => {
  try { res.json(await listarClientesCrm(req.negocioId, req.query || {})); }
  catch (e) { console.error('[CRM] listar:', e.message); res.status(500).json({ error: 'No se pudo cargar la lista de clientes' }); }
});

// Antes de /:id para que "resumen" no se tome como un id.
app.get('/api/admin/clientes/v2/resumen', requireAdminSeguro, async (req, res) => {
  try { res.json(await resumenClientesCrm(req.negocioId)); }
  catch (e) { console.error('[CRM] resumen:', e.message); res.status(500).json({ error: 'No se pudo calcular el resumen' }); }
});

app.get('/api/admin/clientes/v2/:id', requireAdminSeguro, async (req, res) => {
  try {
    if (!esUuidCrm(req.params.id)) return res.status(404).json({ error: 'Cliente no encontrado' });
    const ficha = await fichaClienteCrm(req.negocioId, req.params.id);
    if (!ficha) return res.status(404).json({ error: 'Cliente no encontrado' });
    res.json(ficha);
  } catch (e) { console.error('[CRM] ficha:', e.message); res.status(500).json({ error: 'No se pudo cargar la ficha' }); }
});

app.post('/api/admin/clientes/v2/:id/cerrar-sesiones', requireAdminSeguro, async (req, res) => {
  try {
    if (!esUuidCrm(req.params.id)) return res.status(404).json({ error: 'Cliente no encontrado' });
    const ok = await cerrarSesionesClienteCrm(req.negocioId, req.params.id);
    if (!ok) return res.status(404).json({ error: 'Cliente no encontrado' });
    console.log(`[CRM] sesiones cerradas cliente=${req.params.id} negocio=${req.negocioId} por usuario=${req.usuarioId}`);
    res.json({ ok: true });
  } catch (e) { console.error('[CRM] cerrar sesiones:', e.message); res.status(500).json({ error: 'No se pudieron cerrar las sesiones' }); }
});

// ─── Rewards ──────────────────────────────────────────────────────────────────
import {
  obtenerConfig as obtenerConfigRewards,
  actualizarConfig as actualizarConfigRewards,
  obtenerResumenRewards,
  buscarClientesRewards,
  listarClientesRewards,
  obtenerPerfilRewards,
  obtenerMovimientosCliente,
  obtenerMovimientosRecientes,
  obtenerOCrearCuenta,
  obtenerCuentaPorTelefono,
  calcularPuntos,
  calcularBloquesDisponibles,
  registrarCanje,
  normalizarCuponCanje,
  obtenerCanjeDeFolio,
  revertirMovimientosFolio,
  ajustarPuntosManual,
  ajustarVisitasManual,
  disponibleEnCaja as disponibleRewardsEnCaja,
  inscribirCliente as inscribirClienteRewards,
  esModoVisitas as esModoVisitasRewards,
  RewardsError,
} from './services/rewardsService.js';

// negocioId (Incidente P0): rewardsService usa un parámetro tenantId legado
// (default 'xabor-principal', ver rewardsService.js) desconectado del
// sistema de negocios. Aquí se pasa siempre req.negocioId como tenantId —
// nunca el literal hardcodeado — para que cada negocio solo vea y modifique
// su propio programa de puntos (migración 013 reetiquetó los datos
// existentes de Nonna Maye a su negocio_id real).

// Configuración del programa
app.get('/api/rewards/config', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
  try {
    const config = await obtenerConfigRewards(req.negocioId);
    res.json(config);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Guardar la configuración devuelve LA FILA PERSISTIDA, no un `ok` de
// cortesía. Antes esta ruta respondía `{ok:true}` con solo no haber lanzado
// excepción, y como el servicio hacía un UPDATE sobre una fila inexistente,
// el panel decía «Guardado» sin que hubiera nada guardado. Ahora la única
// forma de responder ok es que la base devuelva el registro escrito.
app.patch('/api/rewards/config', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
  try {
    const config = await actualizarConfigRewards(req.negocioId, req.body);
    if (!config) {
      return res.status(400).json({ error: 'No se recibió ningún campo de configuración válido' });
    }
    res.json({ ok: true, config });
  } catch (e) {
    // Un valor fuera de rango (el vencimiento) es un error de captura, no
    // del servidor: se le dice al administrador qué corregir.
    if (e instanceof RewardsError) return res.status(e.status).json({ error: e.message, codigo: e.codigo });
    console.error(`[Rewards] No se pudo guardar la configuración de ${req.negocioId}: ${e.message}`);
    res.status(500).json({ error: 'No se pudo guardar la configuración' });
  }
});

// Resumen estadístico
app.get('/api/rewards/resumen', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
  try {
    const resumen = await obtenerResumenRewards(req.negocioId);
    res.json(resumen);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Lista de clientes inscritos
app.get('/api/rewards/clientes', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
  try {
    const lista = await listarClientesRewards(req.negocioId);
    res.json(lista);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Búsqueda de clientes (admin y staff — para asignar en POS)
app.get('/api/rewards/clientes/buscar', requireAuthSeguro, requireModulo('rewards'), async (req, res) => {
  const { q = '' } = req.query;
  if (!q.trim()) return res.json([]);
  try {
    // Un código de tarjeta (lo que escribe el lector de QR en caja) se
    // resuelve directo a su persona inscrita; cualquier otro texto sigue con
    // la búsqueda de siempre. null = no era un código.
    const porTarjeta = await clientesPorTarjeta(q, req.negocioId);
    if (porTarjeta) return res.json(porTarjeta);
    // La caja solo ve inscritos; la pestaña Rewards pide `todos=1` para ver
    // también a los «sin inscribir» (ver buscarClientesRewards).
    const lista = await buscarClientesRewards(q, req.negocioId, { todos: req.query.todos === '1' });
    res.json(lista);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Perfil de un cliente + estimación de puntos
app.get('/api/rewards/cliente/:telefono', requireAuthSeguro, requireModulo('rewards'), async (req, res) => {
  try {
    const perfil = await obtenerPerfilRewards(req.params.telefono, req.negocioId);
    if (!perfil) return res.status(404).json({ error: 'No encontrado' });
    // Calcular estimación de puntos según total query param
    const total = parseFloat(req.query.total) || 0;
    if (total > 0) {
      const config = await obtenerConfigRewards(req.negocioId);
      perfil.puntos_estimados = calcularPuntos(total, config);
    }
    res.json(perfil);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Movimientos de un cliente
app.get('/api/rewards/cliente/:telefono/movimientos', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
  try {
    const perfil = await obtenerPerfilRewards(req.params.telefono, req.negocioId);
    if (!perfil?.account_id) return res.json([]);
    // tenantId como defensa en profundidad -- perfil.account_id ya viene de
    // una consulta filtrada por negocioId, pero obtenerMovimientosCliente
    // vuelve a filtrar por tenant_id en la propia consulta, para no
    // depender únicamente de que el account_id llegue ya validado.
    // Modo visitas (4-dic, «separar puntos y visitas»): solo movimientos de
    // visitas. En modo puntos, todo como siempre.
    const soloVisitas = esModoVisitasRewards(await obtenerConfigRewards(req.negocioId));
    const movimientos = await obtenerMovimientosCliente(perfil.account_id, req.negocioId, 50, { soloVisitas });
    res.json(movimientos);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Movimientos recientes globales
app.get('/api/rewards/movimientos', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
  try {
    const soloVisitas = esModoVisitasRewards(await obtenerConfigRewards(req.negocioId));
    const movimientos = await obtenerMovimientosRecientes(req.negocioId, 30, { soloVisitas });
    res.json(movimientos);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Crear o recuperar cliente para Rewards (staff + admin)
// La identidad de Rewards vive en rewards_accounts (nombre incluido,
// aislada por tenant_id) -- `clientes` solo se toca para garantizar que
// la fila exista (lo exige la FK de rewards_accounts.telefono), NUNCA
// para leer o escribir nombre/ultima_visita de un negocio ajeno.
app.post('/api/rewards/cliente', requireAuthSeguro, requireModulo('rewards'), async (req, res) => {
  const { telefono, nombre } = req.body || {};
  if (!String(telefono || '').trim() || !String(nombre || '').trim()) {
    return res.status(400).json({ error: 'Nombre y teléfono requeridos' });
  }
  try {
    // Saneamiento, fase 3: este alta ES la inscripción explícita desde caja
    // (comprar ya no inscribe). La fila de `clientes` que exige la FK la
    // asegura inscribirCliente con DO NOTHING (nunca pisa el nombre de un
    // cliente ajeno), y también la de la Lista. Un teléfono del negocio o un
    // interno no se inscriben (409).
    const { cuenta, nueva, yaInscrito } = await inscribirClienteRewards({
      negocioId: req.negocioId, telefono, nombre, origen: 'caja',
      usuario: String(req.usuarioId || req.user || '') || null,
    });
    const perfil = await obtenerPerfilRewards(cuenta.telefono, req.negocioId);
    res.json({ ok: true, perfil, nueva, yaInscrito });
  } catch (e) {
    if (e instanceof RewardsError) return res.status(e.status).json({ error: e.message, codigo: e.codigo });
    console.error(`[Rewards] No se pudo inscribir en ${req.negocioId}: ${e.message}`);
    res.status(500).json({ error: 'No se pudo inscribir al cliente' });
  }
});

// Consultar bloques de canje disponibles para un cliente en POS
app.get('/api/rewards/cliente/:telefono/canje-disponible', requireAuthSeguro, requireModulo('rewards'), async (req, res) => {
  const { telefono } = req.params;
  const { total } = req.query;
  try {
    const [cuenta, config] = await Promise.all([
      obtenerCuentaPorTelefono(telefono, req.negocioId),
      obtenerConfigRewards(req.negocioId)
    ]);
    // Una cuenta «sin inscribir» conserva su saldo pero no lo canjea: la caja
    // no le ofrece canje (registrarCanje también lo rechaza).
    if (!cuenta || !config || !cuenta.inscrito_at) return res.json({ puntos_balance: 0, bloques: 0, puntos: 0, valor: 0 });
    const totalVenta = parseFloat(total) || 0;
    // Modo visitas (migración 183): la tarjeta de sellos, si hay premio y si
    // esta compra suma. Sin puntos: en visitas no se canjean. `productos`
    // (187): los nombres del carrito, para un cupón de producto gratis.
    let productos = [];
    try {
      const lista = JSON.parse(String(req.query.productos || '[]'));
      if (Array.isArray(lista)) productos = lista.slice(0, 200).map((n) => String(n ?? '').slice(0, 150));
    } catch { productos = []; }
    res.json(await disponibleRewardsEnCaja(cuenta, totalVenta, config, req.negocioId, { productos }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Ajuste manual de puntos — solo admin
app.post('/api/rewards/cliente/:telefono/ajustar', requireAdminSeguro, requireModulo('rewards'), async (req, res) => {
  const { telefono } = req.params;
  const { puntos, tipo, motivo, unidad, visitas } = req.body;
  try {
    const usuario = req.user || 'admin';
    // unidad 'visitas' (migración 183) ajusta los sellos, no los puntos.
    const result = unidad === 'visitas'
      ? await ajustarVisitasManual(telefono, visitas, tipo, motivo, usuario, req.negocioId)
      : await ajustarPuntosManual(telefono, puntos, tipo, motivo, usuario, req.negocioId);
    res.json({ ok: true, ...result });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// ─── Campañas WA ──────────────────────────────────────────────────────────────

// Preview: cuántos destinatarios tiene un segmento
app.get('/api/admin/campanas/preview', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  const { segmento = 'todos' } = req.query;
  try {
    const destinatarios = await obtenerDestinatariosCampana(segmento, req.negocioId);
    res.json({ total: destinatarios.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Historial de campañas
app.get('/api/admin/campanas', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  try {
    res.json(await obtenerCampanas(req.negocioId));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Crear y enviar campaña (background — responde inmediato)
// negocioId OBLIGATORIO en la selección de destinatarios (Incidente P0) —
// antes obtenerDestinatariosCampana no filtraba por negocio en absoluto.
app.post('/api/admin/campanas', requireAdminSeguro, requireModulo('whatsapp'), async (req, res) => {
  const { nombre, segmento = 'todos', mensaje } = req.body;
  if (!nombre || !mensaje) return res.status(400).json({ error: 'nombre y mensaje requeridos' });

  try {
    const destinatarios = await obtenerDestinatariosCampana(segmento, req.negocioId);
    if (destinatarios.length === 0) return res.status(400).json({ error: 'Sin destinatarios para ese segmento' });

    const campanaId = await crearCampana({ nombre, segmento, mensaje, totalDestinatarios: destinatarios.length, negocioId: req.negocioId });
    res.json({ ok: true, campanaId, total: destinatarios.length });

    // Envío en background (1 msg/seg para no saturar la API de Meta)
    // Fase A: credenciales propias del negocio resueltas una vez, antes
    // del loop -- nunca caché global. Si el negocio no tiene integración
    // propia, la campaña completa se omite (se loguea una sola vez, no
    // por cada destinatario).
    const negocioIdCampana = req.negocioId;
    setImmediate(async () => {
      const credenciales = await obtenerCredencialesWhatsappNegocio(negocioIdCampana);
      if (!credenciales) {
        console.log(`[Campaña ${campanaId}] Omitida por completo — sin integración propia verificada para negocio ${negocioIdCampana}`);
        return;
      }
      for (const { telefono, nombre: nomCliente } of destinatarios) {
        const primerNombre = nomCliente?.split(' ')[0] || '';
        const msgPersonalizado = primerNombre
          ? mensaje.replace(/\{nombre\}/gi, primerNombre)
          : mensaje.replace(/,?\s*\{nombre\}/gi, '');
        let ok = false;
        try {
          await enviarMensaje(telefono, msgPersonalizado, credenciales);
          ok = true;
        } catch (e) {
          console.error(`[Campaña ${campanaId}] Error enviando a ${telefono}:`, e.message);
        }
        await registrarEnvioCampana(campanaId, telefono, nomCliente, ok);
        await new Promise(r => setTimeout(r, 1000)); // 1 msg/seg
      }
      await completarCampana(campanaId);
      console.log(`[Campaña ${campanaId}] Completada — ${destinatarios.length} destinatarios`);
    });
  } catch (e) {
    console.error('[Campañas] Error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/admin/rappi/menu-status', requireAdminSeguro, requireModulo('rappi'), async (req, res) => {
  try {
    const { obtenerStoreIdRappiNegocio } = await import('./services/database.js');
    const storeId = await obtenerStoreIdRappiNegocio(req.negocioId);
    if (!storeId) return res.status(409).json({ error: 'Este negocio no tiene una tienda de Rappi vinculada' });
    const result = await consultarAprobacionMenu(storeId);
    res.json({ ok: true, storeId, result });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── Rappi: precio por canal ───────────────────────────────────────────────
// Configura CÓMO se calcula el precio que sale a Rappi, sin tocar nunca el
// precio base del menú (ver src/services/rappiPricing.js). La preferencia
// vive en integraciones_canal.configuracion.rappi_pricing, del negocio de la
// sesión -- nunca se lee ni se escribe la de otro tenant.
app.get('/api/admin/rappi/precios', requireAdminSeguro, requireModulo('rappi'), async (req, res) => {
  try {
    const { obtenerConfiguracionCanal } = await import('./services/database.js');
    const { normalizarPricingRappi, PORCENTAJE_MAXIMO } = await import('./services/rappiPricing.js');
    const cfg = await obtenerConfiguracionCanal(req.negocioId, 'rappi');
    res.json({ ok: true, pricing: normalizarPricingRappi(cfg?.rappi_pricing), porcentajeMaximo: PORCENTAJE_MAXIMO });
  } catch (e) {
    console.error('[Rappi precios] GET:', e.message);
    res.status(500).json({ error: 'No pudimos leer la configuración de precios' });
  }
});

app.put('/api/admin/rappi/precios', requireAdminSeguro, requireModulo('rappi'), async (req, res) => {
  try {
    const { guardarConfiguracionCanal } = await import('./services/database.js');
    const { validarPricingRappi } = await import('./services/rappiPricing.js');
    const validacion = validarPricingRappi(req.body?.pricing);
    if (!validacion.ok) return res.status(400).json({ error: validacion.error });
    const cfg = await guardarConfiguracionCanal(req.negocioId, 'rappi', { rappi_pricing: validacion.valor });
    if (cfg === null) {
      return res.status(409).json({ error: 'Este negocio todavía no tiene la integración de Rappi configurada' });
    }
    res.json({ ok: true, pricing: validacion.valor });
  } catch (e) {
    console.error('[Rappi precios] PUT:', e.message);
    res.status(500).json({ error: 'No pudimos guardar la configuración de precios' });
  }
});

app.post('/api/admin/rappi/subir-menu', requireAdminSeguro, requireModulo('rappi'), async (req, res) => {
  try {
    const { obtenerConfiguracionCanal, obtenerStoreIdRappiNegocio } = await import('./services/database.js');
    const { describirPricingRappi } = await import('./services/rappiPricing.js');
    // La tienda destino es la vinculada a ESTE negocio, nunca RAPPI_STORE_ID
    // (global): antes el menú de Mapolato Obispado se publicaba en la tienda
    // de Nonna Maye. Sin tienda vinculada, falla cerrado.
    const storeId = await obtenerStoreIdRappiNegocio(req.negocioId);
    if (!storeId) return res.status(409).json({ error: 'Este negocio no tiene una tienda de Rappi vinculada' });
    const cfgCanal = await obtenerConfiguracionCanal(req.negocioId, 'rappi');
    const catalogo = await construirCatalogoRappi(req.negocioId, { storeId });
    if (!catalogo.items.length) {
      return res.status(409).json({ error: 'No hay productos publicados en tu Tienda en línea: publícalos ahí y vuelve a subir el menú' });
    }
    const result = await subirCatalogo(catalogo);
    // Queda asentado CON QUÉ REGLA se publicó: si un precio en la app se ve
    // raro, el log dice si fue el ajuste de canal o el menú.
    console.log(`[Rappi] Menú subido manualmente a store …${String(storeId).slice(-4)} (${catalogo.items.length} items, ${describirPricingRappi(cfgCanal?.rappi_pricing)}):`, JSON.stringify(result).slice(0, 200));
    // Rappi no borra lo que ya tenía: se apaga lo que no va y se prende lo
    // que sí (rappiDisponibilidad.js). Si falla, el panel lo dice.
    const { sincronizarDisponibilidadRappi } = await import('./services/rappiDisponibilidad.js');
    const disponibilidad = await sincronizarDisponibilidadRappi(req.negocioId, storeId, catalogo);
    console.log(`[Rappi] Disponibilidad store …${String(storeId).slice(-4)}: ${disponibilidad.apagados} apagados, ${disponibilidad.encendidos} prendidos, ${disponibilidad.errores.length} errores`,
      disponibilidad.errores.length ? disponibilidad.errores.join(' | ').slice(0, 500) : '');
    if (disponibilidad.errores.length) {
      return res.status(502).json({
        error: `El menú se subió, pero Rappi no aceptó apagar o prender productos (lo que no está en tu tienda puede seguir visible): ${disponibilidad.errores[0]}`,
        result, disponibilidad });
    }
    res.json({ ok: true, result, disponibilidad });
  } catch(e) {
    console.error('[Rappi] Error subiendo menú:', e.message);
    if (/blocked for processing/i.test(e.message)) {
      return res.status(409).json({ error: 'Rappi todavía está procesando la subida anterior. Espera unos minutos y vuelve a intentar.' });
    }
    res.status(500).json({ error: e.message });
  }
});

// ⚠ CONFIRMA UN PAGO SIN PROVEEDOR, SIN WEBHOOK Y SIN DINERO REAL.
//
// Por eso NO SE REGISTRA salvo en un entorno de pruebas declarado a proposito:
// en produccion la ruta no existe y el servidor responde 404 porque no hay nada
// que responder. Ser admin no basta -- una credencial filtrada podria marcar
// pedidos como pagados. Esconderla en la UI tampoco basta.
//
// Requiere las DOS condiciones: bandera explicita Y no estar en produccion.
const RUTAS_PRUEBA = process.env.XABOR_RUTAS_PRUEBA === '1' && process.env.NODE_ENV !== 'production';
if (RUTAS_PRUEBA) {
  console.warn('[server] ⚠ RUTAS DE PRUEBA ACTIVAS (XABOR_RUTAS_PRUEBA=1) — jamas en produccion');
// Dispara la MISMA transicion autorizada que usa el webhook verificado
// (confirmarPedidoPendientePago): si esta ruta confirmara por su cuenta, las
// pruebas no probarian el camino real.
app.post('/test/confirmar-pago-tienda', requireAdminSeguro, async (req, res) => {
  const folio = String(req.body?.folio || '').trim();
  if (!folio) return res.status(400).json({ error: 'folio requerido' });
  try {
    await confirmarPagoPedido(folio, req.negocioId);
    await confirmarPedidoPendientePago(folio, req.negocioId);
    autoemitirReciboSilencioso(req.negocioId, folio, 'prueba_pago_tienda').catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    console.error('[test/confirmar-pago-tienda]', e.message);
    res.status(500).json({ error: 'no se pudo confirmar' });
  }
});
// Dispara la MISMA funcion que usan los canales reales (whatsapp-meta.js,
// voice.js) para convertir un pedido activo en reserva programada: la
// transicion DB atomica (062, P0-15E) Y el retiro de la proyeccion en
// memoria (P0-16) -- para que el arnes de muerte de proceso mate al binario
// en el punto exacto que ya prueba xabor_activo_a_programado, y para poder
// probar memoria/panel, sin tener que simular la conversacion con el modelo.
app.post('/test/pedido-programar', requireAdminSeguro, async (req, res) => {
  const folio = String(req.body?.folio || '').trim();
  const programadoPara = req.body?.programadoPara ? new Date(req.body.programadoPara) : null;
  if (!folio || !programadoPara || Number.isNaN(programadoPara.getTime())) {
    return res.status(400).json({ error: 'folio y programadoPara (ISO) requeridos' });
  }
  try {
    // MISMA funcion que llaman whatsapp-meta.js/voice.js (P0-16): la
    // transicion DB atomica Y el retiro de la proyeccion en memoria, nunca
    // solo la primera -- si esta ruta llamara a guardarPedidoProgramado
    // directo, la prueba estaria verificando un camino que ningun canal real
    // usa.
    const r = await convertirPedidoAProgramado({ id: folio, negocioId: req.negocioId }, programadoPara);
    res.json(r);
  } catch (e) {
    console.error('[test/pedido-programar]', e.message);
    res.status(500).json({ error: 'no se pudo programar' });
  }
});
}

app.post('/test/pedido', requireAdminSeguro, requireModulo('pos'), async (req, res) => {
  // Overrides opcionales SOLO de esta ruta de prueba (ya protegida con
  // admin): las suites del primer mensaje a repartidores necesitan crear
  // pedidos con calle/colonia controladas por el flujo real completo.
  const clienteOverride = (req.body && typeof req.body.cliente === 'object' && req.body.cliente !== null) ? req.body.cliente : {};
  const ordenPrueba = {
    cliente: { nombre: 'Cliente Prueba', telefono: '8781234567', calle: 'Av. Tecnológico 123', colonia: 'Centro', entre_calles: 'Juárez y Morelos', ...clienteOverride },
    modalidad: 'entrega a domicilio',
    items: [
      { nombre: 'Chicken Louisiana', cantidad: 1, precio_unitario: 180, notas: '' },
      { nombre: 'Focaccia Bar', cantidad: 1, precio_unitario: 225, notas: 'Spread pesto, proteína salami, queso manchego, toppings lechuga y tomate, aderezo ranch' },
      { nombre: 'Poppi', cantidad: 1, precio_unitario: 79, notas: 'Uva' }
    ],
    subtotal: 484,
    costo_envio: 60,
    descuento: 0,
    total: 544,
    canal: 'prueba_admin',
    negocioId: req.negocioId
  };
  try {
    // P0: canal 'prueba_admin', NO 'test'. 'test' es un canal cuyo JSON lo
    // redacta un LLM y pasa por el validador transaccional; esta ruta es
    // una herramienta interna YA autenticada como admin con items fijos
    // sintéticos -- no es una propuesta del modelo y no debe (ni puede)
    // resolverse contra el menú de cada negocio.
    const pedido = await registrarPedido(ordenPrueba, 'prueba_admin');
    emitirPedido(pedido).catch(e => console.error(`[Pedido] emitirPedido(${pedido.id}) fallo sin emitir efectos externos: ${e.message}`));
    res.json({ ok: true, pedido });
  } catch (e) {
    console.error('[server] Error en /test/pedido:', e.message);
    res.status(500).json({ error: 'No se pudo registrar el pedido de prueba' });
  }
});

// ─── Job: activar pedidos programados ────────────────────────────────────────
// Corre cada 5 minutos — mueve al panel activo los pedidos cuyo horario ya llegó (≤ ahora + 1h)
async function activarPedidosProgramados() {
  try {
    const pendientes = await obtenerPedidosPorActivar();
    for (const row of pendientes) {
      const pedido = row.datos;
      pedido.estado = pedido.estado || 'nuevo';

      // Defensa en profundidad. La consulta SQL ya excluye reservas que aun
      // esperan dinero, pero el scheduler nunca debe depender de una sola
      // barrera para no mandar a cocina un programado impagado.
      if (!puedeActivarsePedidoProgramado(pedido)) {
        console.warn(`[Scheduler] Pedido programado ${row.folio} sigue pendiente de pago — no se activa`);
        continue;
      }

      // negocioId viene del propio pedido (ya resuelto cuando se creó vía
      // WhatsApp/Voz, con el mismo respaldo temporal que usan sus pedidos
      // regulares -- ver registrarPedido en orderManager.js), nunca
      // inventado aquí. Fail closed: si falta o es inválido, se salta esta
      // fila por completo -- no se persiste, no se agrega a memoria, no se
      // emite a ningún panel, y NO se
      // marca activado, para que quede pendiente y se pueda corregir el
      // dato y reintentar en la siguiente corrida del job (5 min después).
      // Nunca se usa Nonna Maye ni ningún otro negocio por defecto. El log
      // solo incluye el folio (identificador interno) -- nunca nombre,
      // teléfono, dirección, items ni el payload completo.
      if (typeof pedido.negocioId !== 'string' || !pedido.negocioId.trim()) {
        console.error(`[Scheduler] Pedido programado ${row.folio} sin negocioId válido — no se activa (queda pendiente para corregir y reintentar)`);
        continue;
      }

      // Persistir en DB (reinsertar en pedidos_activos) y agregar a memoria.
      // negocioId explícito: sin esto, pedidos_activos.negocio_id quedaba
      // NULL para siempre (única escritura de esta fila -- ON CONFLICT
      // DO UPDATE nunca corrige negocio_id después). pedido.negocioId ya
      // fue validado como string no vacío arriba, nunca inventado aquí.
      // EL RETORNO YA NO SE IGNORA.
      //
      // Antes decía que "un conflicto aquí solo puede ser la misma fila
      // re-insertada". Esa premisa cayó con los folios reciclados: mientras el
      // binario viejo estuvo vivo, otro pedido cualquiera podía haber ocupado
      // este número. Si eso pasa y se sigue adelante, la base guarda el pedido
      // AJENO mientras la memoria, el panel y el papel muestran el programado
      // -- el mismo folio nombrando dos cosas distintas.
      const { guardarPedidoActivo, pool: _poolProg } = await import('./services/database.js');
      const { agregarPedidoAMemoria } = await import('./orders/orderManager.js');
      // Conserva created_at de la reserva. Esa marca forma parte de la
      // identidad durable de compras_reales; inventar NOW() al activar haria
      // que el pago y la emision parecieran dos compras del mismo folio.
      const timestampPedido = pedido.timestamp;
      const creadoAtEstable = timestampPedido && Number.isFinite(Date.parse(timestampPedido))
        ? new Date(timestampPedido).toISOString() : row.creado_at;
      const guardado = await guardarPedidoActivo(pedido, pedido.negocioId, creadoAtEstable);

      if (!guardado.ok) {
        // Error real de base: se deja PENDIENTE para el siguiente ciclo. No se
        // marca activado, así que el retry lo recupera.
        console.error(`[Programados] No se pudo persistir ${row.folio}: se reintentara en el proximo ciclo`);
        continue;
      }

      if (!guardado.insertado) {
        // Conflicto. Hay que averiguar QUIÉN ocupa el folio antes de decidir.
        const { rows: [ocupante] } = await _poolProg.query(
          `SELECT negocio_id, datos FROM pedidos_activos WHERE folio = $1`, [row.folio]);
        const mismoProgramado = ocupante
          && ocupante.negocio_id === pedido.negocioId
          && pedido.programado_id
          && ocupante.datos?.programado_id === pedido.programado_id;

        if (!mismoProgramado) {
          // El folio es de OTRO pedido. Nada de memoria, Edge, panel ni papel, y
          // NO se marca activado: la reserva sigue viva para que alguien la mire.
          console.error(
            `[Programados] ANOMALIA: el folio ${row.folio} ya pertenece a otro pedido ` +
            `(negocio=${ocupante?.negocio_id || 'desconocido'}). El programado NO se activa: ` +
            `requiere reemision manual de folio.`);
          console.warn(`[TXN] evento=programado_folio_ocupado negocio=${pedido.negocioId} folio=${row.folio}`);
          continue;
        }
        // Es la misma reserva re-insertada: retry idempotente, se continua.
        console.log(`[Programados] ${row.folio} ya estaba activo con la misma identidad: retry idempotente`);
      }

      agregarPedidoAMemoria(pedido); // ← sin esto, el panel pierde el pedido al recargar

      // P0-11: mismo nucleo que cualquier otro pedido operacional -- NUNCA
      // una segunda implementacion de Edge/panel/impresion aqui. La deuda ya
      // la aseguro el trigger de la 063 en el guardarPedidoActivo() de
      // arriba (el INSERT trae `programado_id`, asi que no es el insert
      // temporal previo a la reserva); emitirPedido() reclama esa deuda,
      // relee el pedido bajo el lock y ejecuta -- incluye el mismo gate de
      // pendiente_pago que antes vivia duplicado aqui. Fire-and-forget con
      // `.catch()`, igual que el resto de los llamadores de este archivo: un
      // fallo en ESTE pedido no debe abortar el resto del lote.
      emitirPedido(pedido).catch(e => console.error(`[Scheduler] emitirPedido(${pedido.id}) fallo sin emitir efectos externos: ${e.message}`));
      // La activacion de la RESERVA es independiente del resultado de la
      // emision operacional: el pedido ya es un activo normal cualquiera, y
      // si la emision falla, la deuda durable (no `activado`) es lo que
      // garantiza el reintento -- ver reconciliarEmisionesOperacionalesPendientes.
      const activado = await marcarPedidoProgramadoActivado(row.folio, pedido.negocioId);
      if (!activado) {
        console.error(`[Scheduler] Pedido ${row.folio} quedó activo pero su reserva sigue pendiente; se reintentará`);
        continue;
      }
      console.log(`[Scheduler] Pedido ${row.folio} activado`);
    }
  } catch (e) {
    console.error('[Scheduler] Error activando pedidos programados:', e.message);
  }
}

// Endpoint para que el panel liste los pedidos programados pendientes
app.get('/api/pedidos-programados', requireAuthSeguro, requireModulo('pos'), async (req, res) => {
  try {
    const cfg = await obtenerConfiguracion(req.negocioId);
    const agenda = cfg.pedidos_programados_visibilidad_v1 === 'true';
    const lista = agenda ? await consultarAgendaProgramados(pool,req.negocioId)
      : await obtenerPedidosProgramadosPendientes(req.negocioId);
    res.set('Cache-Control','no-store');
    if (agenda) res.set('X-Agenda-Programados','v1');
    res.json(lista.map(r => programadoParaConsulta(r,cfg)));
  } catch {
    res.status(503).json({error:'No se pudo consultar la agenda de pedidos programados'});
  }
});

// ─── Transcripciones de llamadas ─────────────────────────────────────────────
app.get('/api/llamadas', requireAdminSeguro, requireModulo('voz'), async (req, res) => {
  const lista = await obtenerLlamadasRecientes(req.negocioId, 30);
  res.json(lista);
});

app.get('/api/llamadas/:callSid', requireAdminSeguro, requireModulo('voz'), async (req, res) => {
  const mensajes = await obtenerTranscripcionPorLlamada(req.params.callSid, req.negocioId);
  res.json(mensajes);
});

// ─── Reporte diario de las 22:01: RETIRADO (asistente del restaurante, Fase 3) ──
// Usaba la conexión de WhatsApp de un negocio por omisión, con un solo número
// global, y Meta lo rechazaba cada noche (credencial vencida). Lo sustituye el
// resumen por WhatsApp de cada sucursal (src/asistenteRestaurante/envioResumen.js),
// que cada sucursal enciende en Configuración › 🤖 Asistente. La variable
// WHATSAPP_ADMIN_NUMERO se queda: la usan las alertas de quejas del bot.

// Descarga de CFDI recibidos del SAT (services/satSync.js): cada 15 min
// verifica las solicitudes vivas de cada negocio con e.firma y, después de
// las 02:00 locales, pide una vez el día anterior.
setInterval(() => {
  tickSAT().catch(e => console.error('[SAT] tick falló:', e.message));
}, 15 * 60 * 1000);

// ─── Job: rescate de conversaciones en espera ────────────────────────────────
// Un cliente puede quedarse esperando sin que nadie se entere. Cuando alguien
// del negocio contesta a mano desde su Business App, el bot calla 30 minutos en
// ESA conversación (takeover, whatsapp-meta.js). Si quien la tomó se distrae,
// el silencio dura hasta que vence el plazo -- y no queda rastro en ningún
// lado. Ocurrió el 2026-09-09: un saludo manual silenció al bot, la clienta
// escribió diez minutos después pidiendo hotcakes, nadie contestó en trece
// minutos, y el restaurante concluyó que el bot se había roto (ya estaba
// callado, por diseño, desde antes).
//
// Este job solo MIRA y AVISA: no responde por nadie, no toca el takeover y no
// escribe en ninguna conversación. Cada minuto, no cada cinco: un cliente
// esperando no admite esa granularidad. Nunca lanza -- el .catch existe para
// que un fallo suyo jamás mate el intervalo.
setInterval(() => {
  revisarConversacionesEnEspera({
    minutos: ESPERA_POR_DEFECTO_MIN,
    broadcastPanel: (negocioId, data) => broadcastNegocio(negocioId, data),
    avisoPanel: registrarAvisoPanel,
    enviarAvisoWhatsapp: async (numero, texto, negocioId) => {
      const credenciales = await obtenerCredencialesWhatsappNegocio(negocioId);
      if (!credenciales) return;   // sin integración propia verificada, no se envía nada
      await enviarMensaje(numero, texto, credenciales);
    },
  }).catch((e) => console.error('[Rescate] job:', e.message));
}, 60 * 1000);

// ─── Job: recordar la atención pendiente al personal, sin tocar el bot ─────
let seguimientoAtencionEnCurso = false;
setInterval(async () => {
  if (seguimientoAtencionEnCurso) return;
  seguimientoAtencionEnCurso = true;
  try {
    await revisarAtencionPendiente({ broadcastPanel: (n, datos) => broadcastNegocio(n, datos) });
  } finally { seguimientoAtencionEnCurso = false; }
}, 60 * 1000);

// ─── Job: las pausas del bot por conversación vencen (P3, 3-oct-2026) ───────
// Una pausa (Tomar conversación, un traspaso del agente, una solicitud de
// persona) no vencía nunca: Obispado juntó 63 y esos clientes no recibían
// respuesta al volver a escribir días después. Cada 5 minutos, SOLO en los
// negocios con `whatsapp_pausa_vence_horas`, las que llevan esas horas sin
// mensajes del personal vuelven al bot (services/vencimientoPausasWhatsapp.js;
// la regla y sus guardas en services/pausaVencePolitica.js). Fuera del camino
// del webhook; nunca lanza. La guarda evita dos corridas encimadas en este
// proceso; entre instancias manda el candado `wa:<negocio>:<teléfono>`.
let vencimientoPausasEnCurso = false;
setInterval(() => {
  if (vencimientoPausasEnCurso) return;
  vencimientoPausasEnCurso = true;
  vencerPausasWhatsapp({
    broadcastPanel: (negocioId, data) => broadcastNegocio(negocioId, data),
    enviarAvisoWhatsapp: async (numero, texto, negocioId) => {
      const credenciales = await obtenerCredencialesWhatsappNegocio(negocioId);
      if (!credenciales) return false;   // sin integración propia verificada, no se envía nada
      return Boolean(await enviarMensaje(numero, texto, credenciales));
    },
  }).catch((e) => console.error('[PAUSA-VENCE] job:', e.message))
    .finally(() => { vencimientoPausasEnCurso = false; });
}, 5 * 60 * 1000);

// ─── Job: descuento al abrir para quien escribió con el negocio cerrado ─────
// Decisión de Mario (10-nov-2026), empezando por Acuña. Solo en los negocios
// con `cerrado_descuento_codigo`; cada minuto, porque la ventana de 24 h de
// WhatsApp del que escribió el domingo a las 7:31 cierra el lunes a las 7:31.
// Fuera del camino del webhook; nunca lanza (services/descuentoTrasCierre.js).
let descuentoTrasCierreEnCurso = false;
setInterval(() => {
  if (descuentoTrasCierreEnCurso) return;
  descuentoTrasCierreEnCurso = true;
  enviarDescuentosTrasCierre({
    broadcastPanel: (negocioId, data) => broadcastNegocio(negocioId, data),
    enviar: async (negocioId, numero, texto) => {
      const credenciales = await obtenerCredencialesWhatsappNegocio(negocioId);
      if (!credenciales) return null;   // sin integración propia verificada, no se envía nada
      const r = await enviarMensaje(numero, texto, credenciales);
      return r?.messages?.[0]?.id || null;
    },
  }).catch((e) => console.error('[DESCUENTO-CIERRE] job:', e.message))
    .finally(() => { descuentoTrasCierreEnCurso = false; });
}, 60 * 1000);

// ─── Job: cola de campañas de WhatsApp con plantilla ────────────────────────
// Pedido de Mario (20-nov-2026). Cada 10 s manda lo que haya en la cola (hasta
// ~8 s por vuelta, de 9:00 a 20:59 hora del negocio); cada 2 min copia los
// acuses de Meta (entregado / leído / no llegó). Fuera del camino del webhook
// y de los pedidos; nunca lanza (services/campanasWa.js).
let colaCampanasEnCurso = false;
setInterval(() => {
  if (colaCampanasEnCurso) return;
  colaCampanasEnCurso = true;
  procesarColaCampanas()
    .catch((e) => console.error('[CAMPANAS-WA] job:', e.message))
    .finally(() => { colaCampanasEnCurso = false; });
}, 10 * 1000);
// Después de los acuses, las bajas (botón de baja o 131050) quedan en la ficha
// del cliente (saneamiento de Clientes, 21-nov-2026).
setInterval(() => {
  sincronizarEntregasCampanas()
    .then(() => registrarBajasCampanas())
    .catch((e) => console.error('[CAMPANAS-WA] acuses:', e.message));
}, 2 * 60 * 1000);

// ─── Job: sincronizar horario de Rappi ───────────────────────────────────────
// Activa/desactiva la tienda en Rappi según el horario real de Xabor.
// Lunes–Sábado 11:00–22:00 (America/Matamoros). Corre al inicio y cada 5 min.
let rappiAbierto = null; // null = estado desconocido al arrancar

// ⚠ LEGADO de un solo negocio: el horario (lunes-sábado 11:00-22:00) está
// escrito aquí y no sale de reglas_atencion, así que la zona es lo de menos.
// Se usa la del proyecto hasta que el job se rediseñe por negocio; ponerle una
// zona configurable a un horario hardcodeado solo daría apariencia de que ya
// es multiempresa.
function estaAbiertoAhora() {
  const now = new Date();
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ_PROYECTO,
    hour12: false,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).formatToParts(now);
  const p = Object.fromEntries(partes.map(x => [x.type, x.value]));
  const dow  = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  const mins = parseInt(p.hour, 10) * 60 + parseInt(p.minute, 10);
  return dow >= 1 && dow <= 6 && mins >= 11 * 60 && mins < 22 * 60;
}

async function sincronizarRappi() {
  if (!process.env.RAPPI_CLIENT_ID || !process.env.RAPPI_CLIENT_SECRET) return; // no configurado
  const abierto = estaAbiertoAhora();
  if (rappiAbierto === abierto) return; // sin cambio — no llamar la API
  try {
    await actualizarEstadoTienda(abierto);
    rappiAbierto = abierto;
    console.log(`[Rappi] Tienda ${abierto ? 'abierta ✅' : 'cerrada 🔴'} (${new Date().toLocaleString('es-MX', { timeZone: TZ_PROYECTO })})`);
  } catch (e) {
    console.error('[Rappi] Error al sincronizar estado:', e.message);
  }
}

// ─── Reconciliación de pagos Clip ─────────────────────────────────────────────
// Revisa cada 5 min si algún pago con enlace ya fue completado (por si el webhook falló)
// negocioId (Incidente P0): obtenerPagosPendientesConLink ya trae
// negocio_id de la propia tabla (nunca del webhook ni de una sesión) --
// se usa ESE para consultar Clip con las credenciales de ESE negocio
// (nunca una cuenta global) y para verificar dueño al confirmar el pago.
async function reconciliarPagosPendientes() {
  // CLIP-G: antes de barrer, marcar con RUIDO DURABLE las filas que llegaron
  // al limite de la ventana operativa sin evidencia terminal del proveedor
  // -- una frontera temporal jamas convierte dinero desconocido en silencio.
  try { await marcarEnvejecidosSinTerminalClip(); } catch (e) {
    console.error('[Clip Reconciliación] Error marcando envejecidos:', e.message);
  }
  // ── 1. Por FILA del ledger ────────────────────────────────────────────────
  //
  // Antes esto recorría `pedidos_activos.datos->>'clip_link_id'`, que guarda UN
  // solo id por pedido y se sobrescribe: de dos checkouts de Clip sobre el
  // mismo pedido, el primero se volvía invisible para la reconciliación. Y el
  // filtro `estado != 'entregado'` perdía de vista los pedidos ya entregados
  // que seguían sin pagar -- justo los que más importa cobrar.
  //
  // Ahora se recorre `pagos`: cada checkout tiene su fila, su referencia
  // externa y su propio destino. Incluye los superseded ('invalidado'), que
  // siguen siendo pagables porque Clip no ofrece cancelación real.
  try {
    const reconciliables = await pagosReconciliablesDeProveedor('clip', 50);
    for (const pago of reconciliables) {
      if (!pago.referencia_externa) continue;      // nunca llegó a haber checkout
      try {
        // MISMO camino que el webhook: una sola implementación de la
        // verificación, o serían dos sitios donde relajar una validación.
        const r = await verificarYAsentarClip({ pago, checkoutId: pago.referencia_externa });
        if (!r.ok) {
          // CLIP expires_at: un requery que devuelve CHECKOUT_EXPIRED se mapea
          // a la transicion COMUN de vencimiento -- nunca a fallido generico,
          // cancelado arbitrario ni (jamas) pagado. procesarExpiracionProveedorClip
          // re-verifica el estado real y solo entonces vence, idempotente. Si
          // la fila ya estaba vencida por el reloj local, devuelve
          // `ya_no_vencible` y no toca nada.
          // CLIP-E: SIN gate de estado -- tambien una fila ya 'vencido' (o
          // 'invalidado'/'fallido') necesita su marca TERMINAL verificada
          // para poder salir del barrido; procesarExpiracionProveedorClip
          // re-verifica, marca el terminal durable y aplica (idempotente) la
          // transicion comun si la fila aun era vencible.
          if (r.razon === 'estado_no_pagado:CHECKOUT_EXPIRED') {
            const rExp = await procesarExpiracionProveedorClip({ pago, checkoutId: pago.referencia_externa });
            console.log(`[Clip Reconciliación] ${pago.pedido_folio} vencido en el proveedor: ${rExp.razon}`);
            continue;
          }
          if (r.razon !== 'estado_no_pagado:CHECKOUT_PENDING') {
            console.warn(`[Clip Reconciliación] ${pago.id}: ${r.razon}`);
          }
          continue;
        }
        await derivarPedidoPorPagoAsentado({
          pagoId: pago.id, negocioId: pago.negocio_id, folio: pago.pedido_folio });
        broadcastNegocio(pago.negocio_id, { tipo: 'pago_confirmado', pedidoId: pago.pedido_folio, proveedor: 'clip' });
        autoemitirReciboSilencioso(pago.negocio_id, pago.pedido_folio, 'reconciliacion_pago').catch(() => {});
        console.log(`[Clip Reconciliación] ✅ Pago ${r.razon} para ${pago.pedido_folio}`);
      } catch (e) {
        console.error(`[Clip Reconciliación] Error en pago ${pago.id}: ${e.message}`);
      }
    }
  } catch (e) {
    console.error('[Clip Reconciliación] Error recorriendo el ledger:', e.message);
  }

  // ── 2. Camino verdaderamente legacy ───────────────────────────────────────
  // Extraido a webhookPagos.reconciliarLegacyClip (CLIP-G): corre bajo la
  // MISMA obligacion financiera por pedido que la creacion/settlement, con
  // re-chequeo del ledger DENTRO del lock (cierra la carrera TOCTOU con el
  // camino moderno) y granularidad por checkout (un enlace legacy con
  // dinero en un folio que ya tiene ledger se registra con anomalia y sin
  // liberar cocina -- nunca en silencio).
  try {
    await reconciliarLegacyClip({ broadcast: broadcastNegocio });
  } catch (e) {
    console.error('[Clip Reconciliación] Error en el camino legacy:', e.message);
  }
}

// ─── Seguimiento WA a oportunidades abandonadas ──────────────────────────────
async function enviarSeguimientoOportunidades() {
  // ⚠ Este job recorre oportunidades de TODOS los negocios en una sola pasada,
  // así que no hay un negocio al que preguntarle su zona. Usa la del proyecto.
  // Para hacerlo por negocio habría que agrupar la consulta por negocio_id,
  // que es un cambio de forma del job y no de zona horaria.
  const tz = TZ_PROYECTO;
  try {
    // Teléfonos de repartidores registrados — excluirlos siempre
    const { rows: reps } = await pool.query(`SELECT telefono FROM repartidores WHERE telefono IS NOT NULL`);
    const telefonosRep = new Set(reps.map(r => r.telefono));

    // Oportunidades pendientes sin seguimiento, creadas el día anterior,
    // y en la misma hora local que tuvieron actividad (ventana de ±30 min)
    const { rows: pendientes } = await pool.query(`
      SELECT
        o.id, o.telefono, o.negocio_id, o.intents_detectados, o.ultima_actividad_at,
        c.nombre,
        EXTRACT(HOUR FROM o.ultima_actividad_at AT TIME ZONE 'UTC' AT TIME ZONE $1) AS hora_original,
        EXTRACT(HOUR FROM NOW() AT TIME ZONE $1) AS hora_actual
      FROM oportunidades o
      LEFT JOIN clientes c ON c.telefono = o.telefono
      WHERE o.estado = 'pendiente'
        AND o.seguimiento_count = 0
        AND o.telefono IS NOT NULL
        AND o.telefono NOT LIKE 'rappi-%'
        -- Que sea al menos del día anterior (no del mismo día)
        AND (o.ultima_actividad_at AT TIME ZONE 'UTC' AT TIME ZONE $1)::date < (NOW() AT TIME ZONE $1)::date
        -- Misma hora que cuando preguntaron (ventana ±1 hora)
        AND ABS(
          EXTRACT(HOUR FROM NOW() AT TIME ZONE $1) -
          EXTRACT(HOUR FROM o.ultima_actividad_at AT TIME ZONE 'UTC' AT TIME ZONE $1)
        ) <= 1
    `, [tz]);

    // Fase A: credenciales resueltas por negocio_id, cacheadas dentro de
    // esta corrida del job -- nunca caché global, nunca se usa la
    // integración de un negocio para el seguimiento de otro.
    const credencialesPorNegocio = new Map();
    async function resolverCredencialesCacheadas(negocioId) {
      if (!negocioId) return null;
      if (!credencialesPorNegocio.has(negocioId)) {
        credencialesPorNegocio.set(negocioId, await obtenerCredencialesWhatsappNegocio(negocioId));
      }
      return credencialesPorNegocio.get(negocioId);
    }

    for (const op of pendientes) {
      // Excluir repartidores
      if (telefonosRep.has(op.telefono)) continue;

      const nombre = op.nombre?.split(' ')[0] || 'cliente';
      let msg;

      if (op.intents_detectados?.includes('pedido_iniciado')) {
        msg = `Hola ${nombre} 👋 Ayer quedaste a punto de hacer tu pedido. ¿Quieres que te ayudemos ahora? 🌮`;
      } else if (op.intents_detectados?.includes('precio_consultado') || op.intents_detectados?.includes('menu_solicitado')) {
        msg = `Hola ${nombre} 😊 Ayer preguntaste sobre nuestro menú. ¿Hay algo en lo que te podamos ayudar hoy? 🌮`;
      } else {
        continue; // sin intent relevante
      }

      const credenciales = await resolverCredencialesCacheadas(op.negocio_id);
      if (!credenciales) {
        console.log(`[Memory] Seguimiento omitido — sin integración propia verificada para negocio ${op.negocio_id || '(sin resolver)'} (op #${op.id})`);
        continue;
      }

      try {
        await enviarMensaje(op.telefono, msg, credenciales);
        await pool.query(
          `UPDATE oportunidades SET seguimiento_enviado_at = NOW(), seguimiento_count = 1
           WHERE id = $1`,
          [op.id]
        );
        console.log(`[Memory] Seguimiento WA enviado a ${op.telefono} (op #${op.id})`);
      } catch (e) {
        console.error(`[Memory] Error enviando seguimiento a ${op.telefono}:`, e.message);
      }
    }
  } catch (e) {
    console.error('[Memory] Error en enviarSeguimientoOportunidades:', e.message);
  }
}

// ─── Inicio ──────────────────────────────────────────────────────────────────
// El servidor NO abre el puerto hasta terminar el bootstrap. Antes,
// server.listen corría EN PARALELO a esta cadena: /health ya respondía y
// podían entrar pedidos (POS, WhatsApp, Rappi) mientras cargarPedidosDesdeDB()
// seguía leyendo. Esa carga reemplazaba el estado en memoria con la
// fotografía previa, así que el pedido recién creado quedaba persistido en
// pedidos_activos pero desaparecía de memoria, y la API respondía después
// "Pedido no encontrado" sobre una fila que sí existía. Lo mismo aplicaba a
// la configuración y a las integraciones, que también se cargan aquí.
//
// Con listen al final, la ventana no existe: mientras el bootstrap corre, el
// puerto está cerrado (Railway reintenta el healthcheck hasta
// healthcheckTimeout = 60s, ver railway.toml; el bootstrap tarda ~1s). Si el
// bootstrap falla, el proceso NO se queda escuchando como si estuviera sano:
// loguea y sale con código 1 para que Railway conserve el deployment previo.
let appReady = false;
export function aplicacionLista() { return appReady; }

async function arrancar() {
  // Antes de tocar la base: en producción no se arranca con secretos de
  // respaldo (services/guardaSecretos.js). Al lanzar, el .catch de abajo sale
  // con código 1 y Railway conserva el deployment anterior.
  if (!secretosListosParaArrancar()) {
    throw new Error('Faltan secretos de producción (ver [Secretos] arriba)');
  }
  console.log('[Startup] Inicializando base...');
  await initDB();
  // Un crash puede ocurrir después del COMMIT de registrarPedido y antes de
  // mover el activo a pedidos_programados. Se reanuda ANTES de cargar el panel
  // en memoria y antes de abrir el puerto: nunca se expone como pedido de hoy.
  const programadosRecuperados = await reconciliarConversionesProgramadasPendientes();
  if (programadosRecuperados) {
    console.log(`[Startup] Programados recuperados tras crash: ${programadosRecuperados}`);
  }
  const negocioId = await resolverNegocioActualPorDefecto();
  await seedMenuDesdeJSON(menuJSON, negocioId);
  console.log('[Startup] Cargando pedidos...');
  const cargados = await cargarPedidosDesdeDB();
  console.log(`[Startup] Pedidos cargados: ${cargados}`);
  await cargarConfig();
  await cargarIntegraciones();
  await iniciarContinuidadWA();
  // Fase 1, bloque 2: las sesiones cerradas antes del despliegue siguen
  // cerradas. Si la tabla falta (sin la 145) se anota y se arranca igual.
  try {
    console.log(`[Startup] Sesiones cerradas recargadas: ${await cargarSesionesRevocadas()}`);
  } catch (e) {
    console.error('[Startup] No se pudieron recargar las sesiones cerradas:', e.message);
  }
  setInterval(() => {
    Promise.all([purgarLimitesVencidos(), purgarSesionesRevocadas()])
      .catch((e) => console.error('[Limites] Error purgando vencidos:', e.message));
  }, 30 * 60 * 1000).unref();

  // Al final de todas las rutas (el módulo ya terminó de registrarlas): un
  // error que llega hasta aquí responde 500 sin detalles internos.
  app.use(manejadorErroresFinal);
  appReady = true;
  iniciarConciliacionBasico();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, () => {
      console.log(`
🌮 =============================================
   Agente Xabor corriendo en puerto ${PORT}
   Panel: http://localhost:${PORT}
   API:   http://localhost:${PORT}/health
🌮 =============================================
  `);
      resolve();
    });
  });
  console.log('[Startup] Aplicación lista para tráfico');
  // Huella en los logs de Railway: qué versión de la Graph API usa este proceso.
  console.log(`[Startup] Graph API de Meta: ${versionGraph()}${versionGraphIgnorada() ? ' (META_GRAPH_VERSION inválida: se ignoró)' : ''}`);

  // Formulario «tienda» (tienda_v1): las miniaturas de los negocios con la
  // bandera whatsapp_flow_tienda_v1 encendida se generan en segundo plano.
  // Sin esperar; con la bandera apagada en todos no se lee ni una foto.
  precalentarTiendaAlArrancar().catch(e =>
    console.warn('[Vitrina] Precalentamiento al arrancar falló:', e?.message));


  // Trabajos periódicos: después de escuchar, para que nada de esto pueda
  // retrasar la disponibilidad del servicio.
  // Activar pedidos programados cada 5 minutos
  activarPedidosProgramados();
  setInterval(activarPedidosProgramados, 5 * 60 * 1000);
  setInterval(() => {
    reconciliarConversionesProgramadasPendientes().catch(e =>
      console.error('[Programados] Reconciliación de conversiones falló:', e.message));
  }, 60 * 1000);

  // Red de seguridad de los pagos: recoge las emisiones que un crash dejo a
  // medias entre "el dinero esta confirmado" y "la comanda salio". Sin esto un
  // pedido pagado podia quedarse sin papel para siempre, porque su estado ya
  // no era pendiente_pago y nadie lo reintentaba.
  reconciliarEmisionesPendientes().catch(e =>
    console.error('[Pagos] Reconciliacion inicial de emisiones fallo:', e.message));

  // Reconciliacion de Mercado Pago: recupera cobros cuyo webhook se perdio o
  // cuya reconsulta fallo. Sin esto, "se dependera de la reconciliacion" era
  // una promesa sin respaldo -- el reconciliador existente es solo de Clip.
  setInterval(() => {
    reconciliarPagosMercadoPago().catch(e =>
      console.error('[Pagos] Reconciliacion MP fallo:', e.message));
  }, 3 * 60 * 1000);

  // Deudas de derivacion: pagos con el dinero ya asentado cuyo pedido no se
  // libero porque el proceso murio en esa ventana. Se corre al arrancar --
  // arrancar ES el momento en que puede haber quedado una -- y despues cada
  // minuto, que es barato: el indice parcial no ve nada cuando no hay deuda.
  reconciliarDerivacionesPendientes().catch(e =>
    console.error('[Pagos] Recuperacion inicial de derivaciones fallo:', e.message));

  // Candidatos de Clip pendientes de verificar: el aviso llegó, el id quedó
  // guardado y la verificación no llegó a completarse. Al arrancar y cada
  // minuto, porque ahí puede haber dinero real esperando.
  reconciliarCandidatosClip().catch(e =>
    console.error('[Pagos] Recuperacion inicial de candidatos Clip fallo:', e.message));
  setInterval(() => {
    reconciliarCandidatosClip().catch(e =>
      console.error('[Pagos] Recuperacion de candidatos Clip fallo:', e.message));
  }, 60 * 1000);

  // Expiracion de esperas de pago. El intervalo solo dispara; la exclusividad
  // esta en la base, asi que varias instancias pueden correrlo a la vez.
  expirarPagosVencidos().catch(e =>
    console.error('[Pagos] Expiracion inicial fallo:', e.message));
  setInterval(() => {
    expirarPagosVencidos().catch(e =>
      console.error('[Pagos] Expiracion fallo:', e.message));
  }, 60 * 1000);
  setInterval(() => {
    reconciliarDerivacionesPendientes().catch(e =>
      console.error('[Pagos] Recuperacion de derivaciones fallo:', e.message));
  }, 60 * 1000);

  // Rewards: devolver los puntos de los pedidos que acabaron cancelados y
  // todavia tienen el canje vivo. Va JUSTO detras de la expiracion de pagos
  // porque ese job es quien cancela un pedido de la tienda que nadie pago --
  // y un checkout abandonado no puede costarle los puntos al cliente. Es un
  // barrido en segundo plano, nunca en el camino sincronico de una venta, y
  // es idempotente: reejecutarlo no mueve un punto de mas.
  const barridoRewards = () =>
    import('./services/tiendaRewards.js')
      .then(m => m.reconciliarCanjesDePedidosCancelados())
      .catch(e => console.error('[Rewards] Barrido de canjes cancelados fallo:', e.message));
  barridoRewards();
  setInterval(barridoRewards, 5 * 60 * 1000);
  // Rewards: vencimiento de puntos por meses sin compra (saneamiento, fase 3).
  // Apagado de entrada: sin vigencia configurada no hace nada. Cada hora basta
  // (el plazo se mide en meses) y es idempotente.
  const vencimientoRewards = () =>
    import('./services/rewardsVencimiento.js')
      .then(m => m.vencerPuntos())
      .catch(e => console.error('[Rewards] Vencimiento de puntos fallo:', e.message));
  vencimientoRewards();
  setInterval(vencimientoRewards, 60 * 60 * 1000);
  // Rewards: poner al día los pases de Google Wallet (saldo, nombre, nivel) y
  // vencer los de tarjetas reemitidas (Fase 2 de la tarjeta digital). Sin las
  // credenciales de Google en el servidor no hace nada, ni lee la base.
  const walletGoogle = () =>
    import('./services/rewardsWalletGoogle.js')
      .then(m => m.sincronizarPasesGoogle())
      .catch(e => console.error('[RewardsWallet] Sincronización con Google falló:', e.message));
  walletGoogle();
  setInterval(walletGoogle, 5 * 60 * 1000);
  // Lo mismo para Apple Wallet (Fase 3): anota qué pases cambiaron, avisa por
  // APNs a los iPhones que los tienen y anula los de tarjetas reemitidas. Sin
  // APPLE_WALLET_CREDENCIALES no hace nada, ni lee la base.
  const walletApple = () =>
    import('./services/rewardsWalletApple.js')
      .then(m => m.sincronizarPasesApple())
      .catch(e => console.error('[RewardsWallet] Avisos de Apple Wallet fallaron:', e.message));
  walletApple();
  setInterval(walletApple, 5 * 60 * 1000);
  // Auditoria multicanal: repone usos que un timeout/crash dejo despues de
  // persistir la venta. Es idempotente y cubre activos y programados.
  reconciliarUsosPromocionesFaltantes().catch(e =>
    console.error('[Promos] Reconciliacion inicial fallo:', e.message));
  setInterval(() => {
    reconciliarUsosPromocionesFaltantes().catch(e =>
      console.error('[Promos] Reconciliacion fallo:', e.message));
  }, 5 * 60 * 1000);
  // CRM: cada teléfono real que pide en un negocio es cliente de ese negocio.
  // El reconciliador crea las fichas que falten a partir de los pedidos
  // recientes (de cualquier canal), en segundo plano e idempotente -- nunca
  // en el camino síncrono de un pedido ni tocando orderManager.
  // Antes, el número de WhatsApp de cada sucursal queda como teléfono del
  // negocio (a Meta se le pregunta a lo más cada 6 h): así un pedido capturado
  // con él no da de alta a un cliente.
  const reconciliarCrm = () =>
    import('./services/clientesSaneamiento.js')
      .then(m => m.asegurarTelefonosWhatsapp())
      .then(() => import('./services/clientesCrm.js'))
      .then(m => m.reconciliarClientesDesdePedidos())
      // Después de dar de alta a los clientes nuevos: el aviso de promociones
      // por omisión en cada tienda que no tenga, y la aceptación de quien pidió
      // en la tienda con el aviso a la vista (services/avisoPromociones.js).
      .then(() => import('./services/avisoPromociones.js'))
      .then(m => m.asegurarAvisoInicial().then(() => m.registrarAceptacionesTienda()))
      .catch(e => console.error('[CRM] Reconciliacion de clientes fallo:', e.message));
  reconciliarCrm();
  setInterval(reconciliarCrm, 5 * 60 * 1000);
  // Fase 2: registro estructurado de líneas (producto, modificadores, nota),
  // DERIVADO de las ventas y solo para negocios con `lineas_estructuradas`.
  // Lee pedidos_activos sin escribirlo; nunca en el camino de un pedido.
  const estructurarLineas = () =>
    import('./services/lineasEstructuradasProceso.js')
      .then(m => m.procesarNegociosConBandera())
      .catch(e => console.error('[Lineas] Proceso de líneas estructuradas falló:', e.message));
  setTimeout(estructurarLineas, 60 * 1000);
  setInterval(estructurarLineas, 5 * 60 * 1000);
  // Asistente del restaurante, Fase 1: una revisión al día por sucursal con
  // asistente_restaurante_v1, entre las 6:00 y las 12:00 de su hora. Solo lee
  // ventas (transacción de solo lectura) y escribe en sus propias tablas.
  const revisarAsistente = () =>
    import('./asistenteRestaurante/proceso.js')
      .then(m => m.correrSucursalesPendientes())
      .catch(e => console.error('[Asistente] La revisión de la mañana falló:', e.message));
  setTimeout(revisarAsistente, 90 * 1000);
  setInterval(revisarAsistente, 60 * 1000);
  // Fase 3: el resumen por WhatsApp de cada sucursal que lo encendió (diario
  // a su hora y semanal los lunes). Nunca en el camino de un pedido.
  const enviarResumenesAsistente = () =>
    import('./asistenteRestaurante/envioResumen.js')
      .then(m => m.enviarResumenesPendientes())
      .catch(e => console.error('[Asistente] El resumen por WhatsApp falló:', e.message));
  setInterval(enviarResumenesAsistente, 60 * 1000);
  setInterval(() => {
    reconciliarEmisionesPendientes().catch(e =>
      console.error('[Pagos] Reconciliacion de emisiones fallo:', e.message));
  }, 60 * 1000);

  // P0-11: deuda durable de emision OPERACIONAL (nunca depende de memoria).
  // Recoge lo que un crash dejo a medias entre "el pedido existe" y "la
  // comanda salio", para CUALQUIER pedido operacional -- pagado en linea o
  // no. Al arrancar (arrancar ES el momento en que puede haber quedado una)
  // y cada 45s despues: la exclusividad la da el advisory lock en DB, asi
  // que varias instancias pueden correrlo a la vez sin duplicar efectos.
  reconciliarEmisionesOperacionalesPendientes().catch(e =>
    console.error('[Emision] Reconciliacion inicial de emision operacional fallo:', e.message));
  setInterval(() => {
    reconciliarEmisionesOperacionalesPendientes().catch(e =>
      console.error('[Emision] Reconciliacion de emision operacional fallo:', e.message));
  }, 45 * 1000);

  // Respuestas del agente de WhatsApp que quedaron COMPROMETIDAS (estado +
  // outbox en la misma transacción) pero sin entregar porque el proceso cayó
  // entre el commit y el envío. Se reclaman con arrendamiento, se entregan
  // una sola vez y la aceptación de Meta se escribe ANTES que el historial:
  // un fallo al guardar el historial ya no puede reenviar lo que Meta aceptó.
  // Un resultado incierto pasa a una persona. Ver entregaDeRespuestas.js.
  const despacharRespuestasDelAgente = async () => {
    const [{ despacharRespuestasPendientes }, canalMeta] = await Promise.all([
      import('./mesero-agente/entregaDeRespuestas.js'), import('./channels/whatsapp-meta.js')]);
    const r = await despacharRespuestasPendientes({
      // Solo el transporte: devuelve lo que diga Meta, o null si ni siquiera
      // se intentó (sin credenciales), que es un rechazo confirmado.
      enviar: async ({ negocioId, telefono, texto, interactivo }) => {
        let credenciales;
        try { credenciales = await obtenerCredencialesWhatsappNegocio(negocioId); }
        catch (e) {
          console.error(`[AGENTE-OUTBOX] sin credenciales para enviar (negocio ${negocioId}): ${e.message}`);
          return null;
        }
        return canalMeta.enviarMensaje(telefono, texto, credenciales, interactivo);
      },
      registrarHistorial: ({ wamid, fila }) => guardarMensaje(
        fila.carga?.telefono, '', 'saliente', fila.carga?.texto, fila.negocio_id, 'bot', wamid),
      // Rechazo agotado, vencida, incierta o emisor muerto: el cliente no
      // recibió la respuesta y la conversación pasa a una persona (pausa +
      // panel + aviso al encargado). La fila guarda la confirmación; lo que
      // no se confirme se retoma en el siguiente ciclo.
      alHumano: canalMeta.entregarRespuestaFallidaAPersona,
    });
    if (r.tomadas || r.colgadas || r.humanasConfirmadas || r.humanasPendientes) {
      console.log(`[AGENTE-OUTBOX] respuestas: ${JSON.stringify(r)}`);
    }
  };
  // Una corrida a la vez por proceso: con Meta lento, una corrida nueva sobre
  // un lote que la anterior todavía procesa barrería filas no intentadas.
  let despachoEnCurso = false;
  setInterval(() => {
    if (despachoEnCurso) return;
    despachoEnCurso = true;
    despacharRespuestasDelAgente()
      .catch(e => console.error('[AGENTE-OUTBOX] despacho falló:', e.message))
      .finally(() => { despachoEnCurso = false; });
  }, 30 * 1000);

  // Sincronizar horario de Rappi al arrancar y cada 5 minutos
  sincronizarRappi();
  setInterval(sincronizarRappi, 5 * 60 * 1000);
  // Reconciliar pagos Clip pendientes al arrancar y cada 5 minutos
  reconciliarPagosPendientes();
  // Intervalo del reconciliador de pagos: 5 min en produccion, SIEMPRE.
  // El override por variable es EXCLUSIVO de pruebas (candado NODE_ENV):
  // permite demostrar que un webhook perdido HORAS despues del arranque se
  // recupera en un ciclo normal, sin reiniciar nada (CLIP-G).
  const intervaloPagosMs = (process.env.NODE_ENV !== 'production'
      && Number(process.env.XABOR_PAGOS_RECONCILIACION_INTERVALO_MS) > 0)
    ? Number(process.env.XABOR_PAGOS_RECONCILIACION_INTERVALO_MS)
    : 5 * 60 * 1000;
  setInterval(reconciliarPagosPendientes, intervaloPagosMs);
  // El cliente puede timbrar en factura.space sin volver a tocar Xabor. Este
  // barrido refleja el CFDI en facturas_pedido y vuelve idempotentemente a
  // intentar recibos cuya llamada quedó a medias.
  reconciliarRecibosFacturacion().catch(e => console.error('[Facturacion] Reconciliación inicial falló:', e.message));
  setInterval(() => {
    reconciliarRecibosFacturacion().catch(e => console.error('[Facturacion] Reconciliación falló:', e.message));
  }, 5 * 60 * 1000);
  // La credencial de WhatsApp que Meta deja de aceptar (31-oct-2026): la de
  // Obispado venció a los 60 días y el bot quedó mudo un día entero sin que
  // nadie lo supiera. Cada 10 minutos se consulta el número a Meta; un rechazo
  // pone la tarjeta en «Requiere reconexión» y avisa por push, y una
  // credencial viva avisa 7, 3 y 1 días antes de vencer. Solo lee de Meta,
  // nunca escribe a un cliente (services/vigilanciaCredencialWhatsapp.js).
  let vigilanciaCredencialEnCurso = false;
  const vigilarCredencial = () => {
    if (vigilanciaCredencialEnCurso) return;
    vigilanciaCredencialEnCurso = true;
    vigilarCredencialesWhatsapp({ enviarPush: enviarPushANegocio })
      .catch((e) => console.error('[WA-CREDENCIAL] job:', e.message))
      .finally(() => { vigilanciaCredencialEnCurso = false; });
  };
  setTimeout(() => {
    vigilarCredencial();
    setInterval(vigilarCredencial, 10 * 60 * 1000);
  }, 2 * 60 * 1000);
  // Memory Engine: detectar conversaciones abandonadas cada 10 minutos y enviar seguimiento
  setInterval(async () => {
    await detectarConversacionesAbandonadas(30);
    await enviarSeguimientoOportunidades();
  }, 10 * 60 * 1000);
  // Memory Engine: enriquecer perfiles de clientes cada 2 horas
  setTimeout(() => {
    enriquecerTodosLosPerfiles(); // primer cálculo inicial (con delay para no sobrecargar arranque)
    setInterval(enriquecerTodosLosPerfiles, 2 * 60 * 60 * 1000);
  }, 30 * 1000);
}

arrancar().catch(e => {
  // Sin estado inicial completo no se acepta tráfico: nunca se sirve un
  // servicio "sano" que perdería o duplicaría pedidos. Solo el mensaje del
  // error, jamás credenciales ni la URL de conexión.
  console.error('[Startup] ERROR durante el arranque — la aplicación no acepta tráfico:', e.message);
  process.exit(1);
});
