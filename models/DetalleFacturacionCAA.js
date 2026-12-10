import { DataTypes, Model } from "sequelize";
import { sequelize } from "../db/database.js";

export class DetalleFacturacionCAABot extends Model {}

DetalleFacturacionCAABot.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    consecutivo: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
    },
    facturacion_caa_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "facturacion_caa_bot",
        key: "id",
      },
      onDelete: "RESTRICT",
    },
    doc_paciente: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    num_atencion_go: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    num_venta: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    num_estado_cuenta: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    cod_producto: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    categoria: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    cantidad: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    estado_proceso: {
      type: DataTypes.ENUM("pendiente", "procesado", "error", "inactivo", "excluido"),
      allowNull: false,
      defaultValue: "pendiente",
    },
    observacion: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    tipo_producto: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    estado: {
      type: DataTypes.TINYINT,
      allowNull: false,
      defaultValue: 1,
    },
    existe_producto: {
      type: DataTypes.TINYINT,
      allowNull: false,
      defaultValue: 1,
    },
    fecha_venta: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    producto: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    val_unitario: {
      type: DataTypes.DECIMAL(18, 2),
      allowNull: true,
    },
    valor_total: {
      type: DataTypes.DECIMAL(18, 2),
      allowNull: true,
    },
  },
  {
    sequelize,
    modelName: "DetalleFacturacionCAABot",
    tableName: "detalle_facturacion_caa_bot",
    timestamps: true,
    indexes: [
      {
        name: 'idx_detalle_facturacion_caa_unico',
        unique: true,
        fields: [
          "num_atencion_go",
          "num_venta",
          "cod_producto",
          "consecutivo",
        ],
      },
    ],
  },
);
