function plainRecord(value) {
  return value?.toObject ? value.toObject() : { ...value };
}

function minimizeHospitalVial(value) {
  const record = plainRecord(value);
  delete record.donorId;
  delete record.donorUhid;
  delete record.donorManualId;
  delete record.batchId;
  delete record.statusHistory;
  return record;
}

// Hospital "My Stock" shows the donor's manual Donor ID and UHID so staff can pick a vial to map.
// The internal donor record ID, batch ID and movement history stay hidden.
function hospitalStockVial(value, donor) {
  return { ...minimizeHospitalVial(value), donorUhid: donor?.uhid || "", donorManualId: donor?.manualDonorId || "" };
}

function minimizeHospitalOrder(value) {
  const record = plainRecord(value);
  delete record.donorId;
  return record;
}

function minimizeCeoOrder(value) {
  const record = plainRecord(value);
  return {
    orderId: record.orderId,
    hospitalId: record.hospitalId,
    centreId: record.centreId,
    items: record.items,
    status: record.status,
    vialCount: Array.isArray(record.vialIds) ? record.vialIds.length : 0,
    dispatchedAt: record.dispatchedAt,
    receivedAt: record.receivedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  };
}

module.exports = { minimizeHospitalVial, hospitalStockVial,minimizeHospitalOrder, minimizeCeoOrder };
