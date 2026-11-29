-- Staff may link an unmatched thread to a patient (the API only updates a null patient_id).
grant update (patient_id) on aarogyam.patient_threads to app_user;
